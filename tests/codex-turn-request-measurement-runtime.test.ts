import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { disposeAllCodexAppServerClients, streamCodexWithAppServer } from "../electron/providers/codex-app-server-runtime";
import { buildProviderTurnPrompt } from "../src/lib/providers/provider-request-translators";
import type { BridgeEvent } from "../electron/providers/types";
import type { CanonicalConversationRequest } from "../src/lib/providers/provider.types";

/**
 * The Codex runtime records, on the turn's usage, whether it resumed the
 * stored thread and how much history its request re-sent. The Claude side is
 * covered in `claude-turn-request-measurement-runtime.test.ts`.
 */

const directories: string[] = [];
let originalMcpOwner: string | undefined;
beforeEach(() => {
  originalMcpOwner = process.env.STAVE_LOCAL_MCP_OWNER_PID;
  // The fake server must not pick up the running desktop app's MCP manifest.
  process.env.STAVE_LOCAL_MCP_OWNER_PID = String(process.pid);
});
afterEach(() => {
  if (originalMcpOwner === undefined) delete process.env.STAVE_LOCAL_MCP_OWNER_PID;
  else process.env.STAVE_LOCAL_MCP_OWNER_PID = originalMcpOwner;
  disposeAllCodexAppServerClients();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

// A real child process exercises the JSON-RPC transport. It never calls a
// model: each turn reports fixed token usage and completes.
function fakeServer() {
  const cwd = mkdtempSync(join(tmpdir(), "stave-turn-request-test-"));
  directories.push(cwd);
  const executable = join(cwd, "codex");
  const receipts = join(cwd, "receipts.jsonl");
  writeFileSync(executable, `#!${process.execPath}
import { createInterface } from "node:readline";
import { appendFileSync } from "node:fs";
if (process.argv.includes("--version")) { console.log("codex-cli 0.162.1"); process.exit(0); }
const send = (message) => console.log(JSON.stringify({ jsonrpc: "2.0", ...message }));
const record = (entry) => appendFileSync(${JSON.stringify(receipts)}, JSON.stringify(entry) + "\\n");
let threads = 0, turns = 0;
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (!m.method || m.id == null) return;
  let result = {};
  if (m.method === "config/read") result = { config: {}, layers: [] };
  if (m.method === "configRequirements/read") result = { requirements: null };
  if (m.method === "account/read") result = { account: null, requiresOpenaiAuth: false };
  if (m.method === "thread/start") result = { thread: { id: "thread-" + (++threads) } };
  if (m.method === "thread/resume") result = { thread: { id: m.params.threadId } };
  if (m.method === "thread/start" || m.method === "thread/resume") record({ method: m.method, threadId: result.thread.id });
  let turnId;
  if (m.method === "turn/start") {
    turnId = "turn-" + (++turns);
    result = { turn: { id: turnId } };
    record({ method: m.method, threadId: m.params.threadId, text: m.params.input.filter((item) => item.type === "text").map((item) => item.text).join("") });
  }
  send({ id: m.id, result });
  if (turnId) setTimeout(() => {
    const threadId = m.params.threadId;
    const usage = { inputTokens: 12000, outputTokens: 40, cachedInputTokens: 9000, cacheWriteInputTokens: 0, reasoningOutputTokens: 0 };
    send({ method: "thread/tokenUsage/updated", params: { threadId, turnId, tokenUsage: { total: usage, last: usage } } });
    send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
  }, 10);
});
`);
  chmodSync(executable, 0o755);
  const read = () => existsSync(receipts)
    ? readFileSync(receipts, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { method: string; threadId: string; text?: string })
    : [];
  return { cwd, executable, read };
}

// Forty messages from a Claude-era conversation: far over the replay budget.
const claudeHistory: CanonicalConversationRequest["history"] = Array.from({ length: 40 }, (_, index) => {
  const text = `message ${index} ${"x".repeat(900)}`;
  return {
    role: index % 2 ? "assistant" : "user",
    providerId: index % 2 ? "claude-code" : "user",
    model: index % 2 ? "claude" : "user",
    messageId: `message-${index}`,
    content: text,
    parts: [{ type: "text", text }],
  };
});

function conversation(args: { history: CanonicalConversationRequest["history"]; resume?: CanonicalConversationRequest["resume"] }): CanonicalConversationRequest {
  return {
    target: { providerId: "codex", model: "gpt" },
    mode: "chat",
    history: args.history,
    ...(args.resume ? { resume: args.resume } : {}),
    input: { role: "user", providerId: "user", model: "user", content: "Continue.", parts: [{ type: "text", text: "Continue." }] },
    contextParts: [],
  };
}

async function runTurn(server: ReturnType<typeof fakeServer>, args: { taskId: string; conversation: CanonicalConversationRequest; freshSession?: boolean; model?: string; agentRunKey?: string }) {
  const events: BridgeEvent[] = [];
  await streamCodexWithAppServer({
    providerId: "codex", turnId: `stave-${args.taskId}-${Date.now()}`, cwd: server.cwd, taskId: args.taskId, prompt: "Continue.",
    conversation: args.conversation,
    ...(args.freshSession ? { freshSession: true } : {}),
    runtimeOptions: { codexBinaryPath: server.executable, model: args.model },
    ...(args.agentRunKey ? { staveTurnGrants: { agentRunKey: args.agentRunKey } } : {}),
    onEvent: (event) => events.push(event),
  });
  const usage = events.filter((event): event is Extract<BridgeEvent, { type: "usage" }> => event.type === "usage");
  expect(usage.length).toBeGreaterThan(0);
  const receipts = server.read();
  return {
    usage: usage.at(-1)!,
    thread: receipts.filter((entry) => entry.method !== "turn/start").at(-1)!,
    sent: receipts.filter((entry) => entry.method === "turn/start").at(-1)!.text!,
  };
}

describe("Codex turn request measurement", () => {
  test("a resumed stored thread records resumed; a new thread records new and its replay", async () => {
    const server = fakeServer();
    const taskId = "codex-turn-request-measurement";
    const first = await runTurn(server, { taskId, conversation: conversation({ history: [] }) });
    expect(first.thread).toEqual({ method: "thread/start", threadId: "thread-1" });
    expect(first.usage.turnRequest).toEqual({ nativeSession: "new", replayedHistoryChars: 0, omittedHistoryMessages: 0 });

    // The same task again: the runtime resumes the thread it stored, and the
    // conversation is already synced through its last message.
    const resumed = await runTurn(server, {
      taskId,
      conversation: conversation({ history: claudeHistory, resume: { nativeSessionId: "thread-1", syncedThroughMessageId: "message-39" } }),
    });
    expect(resumed.thread).toEqual({ method: "thread/resume", threadId: "thread-1" });
    expect(resumed.sent).not.toContain("[Task Shared Context]");
    expect(resumed.usage.turnRequest).toEqual({ nativeSession: "resumed", replayedHistoryChars: 0, omittedHistoryMessages: 0 });

    // A new thread (an Agent run's account switch): nothing resumed, the
    // over-budget history re-sent within the replay budget.
    const fresh = conversation({ history: claudeHistory, resume: { nativeSessionId: "thread-1", syncedThroughMessageId: "message-39" } });
    const switched = await runTurn(server, { taskId, freshSession: true, conversation: fresh });
    expect(switched.thread).toEqual({ method: "thread/start", threadId: "thread-2" });
    const block = switched.sent.split("[Task Shared Context]\n\n")[1]!.split("\n\n[Current User Input]")[0]!;
    expect(switched.usage.turnRequest).toEqual({
      nativeSession: "new",
      replayedHistoryChars: block.length,
      omittedHistoryMessages: expect.any(Number),
    });
    const omitted = switched.usage.turnRequest!.omittedHistoryMessages;
    expect(omitted).toBeGreaterThan(0);
    expect(claudeHistory.filter((message) => block.includes(`message ${message.messageId!.slice("message-".length)} `)))
      .toHaveLength(claudeHistory.length - omitted);
    // The request Codex received is the one built without the measurement.
    expect(switched.sent).toBe(buildProviderTurnPrompt({
      providerId: "codex", prompt: "Continue.", conversation: fresh, activeResumeSessionId: null,
    }));
  }, 20_000);
});

test("returning to a cached Codex model can select a thread that missed intervening turns", async () => {
  const server = fakeServer();
  const taskId = "switch-codex-cached-model";
  const first = await runTurn(server, { taskId, model: "model-a", conversation: conversation({ history: [] }) });
  const threadA = first.thread.threadId;
  const history = claudeHistory.slice(0, 8).map((message, index) =>
    index === 1 || index === 5 ? { ...message, providerId: "codex" as const } : message,
  );
  const threadBRequest = conversation({
    history: history.slice(0, 4),
    resume: { nativeSessionId: threadA, syncedThroughMessageId: "message-1" },
  });
  // Grant isolation on a different model key rotates the thread and leaves
  // model A's cache entry intact.
  const granted = await runTurn(server, { taskId, model: "model-b", agentRunKey: "switch-run", conversation: threadBRequest });
  const threadB = granted.thread.threadId;
  expect(threadB).not.toBe(threadA);
  expect(granted.usage.turnRequest).toMatchObject({ nativeSession: "new", omittedHistoryMessages: 0 });
  expect(granted.sent).toContain("message 3 ");

  const returned = await runTurn(server, {
    taskId, model: "model-a",
    conversation: conversation({ history, resume: { nativeSessionId: threadB, syncedThroughMessageId: "message-5", syncedThroughMessageIdBySession: { [threadA]: "message-1" } } }),
  });
  expect(returned.thread).toEqual({ method: "thread/resume", threadId: threadA });
  expect(returned.usage.turnRequest!.replayedHistoryChars).toBeGreaterThan(0);
  expect(returned.sent.split("message 3 ")).toHaveLength(2);
  expect(returned.sent.split("message 7 ")).toHaveLength(2);
  expect(returned.sent).not.toContain("message 1 ");

  const caughtUp = await runTurn(server, {
    taskId, model: "model-a",
    conversation: conversation({ history, resume: { nativeSessionId: threadA, syncedThroughMessageId: "message-7" } }),
  });
  expect(caughtUp.thread).toEqual({ method: "thread/resume", threadId: threadA });
  expect(caughtUp.sent).not.toContain("message 7 ");
  expect(caughtUp.usage.turnRequest).toEqual({ nativeSession: "resumed", replayedHistoryChars: 0, omittedHistoryMessages: 0 });
}, 20_000);

test("an MCP change starts a fresh Codex thread despite the saved cursor", async () => {
  const server = fakeServer();
  const taskId = "switch-codex-mcp";
  const config = join(server.cwd, ".codex", "config.toml");
  mkdirSync(join(server.cwd, ".codex"));
  writeFileSync(config, '[mcp_servers.example]\ncommand = "first"\n');
  const first = await runTurn(server, { taskId, conversation: conversation({ history: [] }) });
  const resume = { nativeSessionId: first.thread.threadId, syncedThroughMessageId: "message-37" };

  writeFileSync(config, '[mcp_servers.example]\ncommand = "second"\n');
  const refreshed = await runTurn(server, { taskId, conversation: conversation({ history: claudeHistory, resume }) });
  expect(refreshed.thread.method).toBe("thread/start");
  expect(refreshed.sent).toContain("message 37 ");
  expect(refreshed.usage.turnRequest).toMatchObject({ nativeSession: "new" });
  expect(refreshed.usage.turnRequest!.omittedHistoryMessages).toBeGreaterThan(0);
}, 20_000);
