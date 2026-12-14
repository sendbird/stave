import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { disposeAllCodexAppServerClients, streamCodexWithAppServer } from "../electron/providers/codex-app-server-runtime";
import type { BridgeEvent } from "../electron/providers/types";

const directories: string[] = [];
afterEach(() => {
  disposeAllCodexAppServerClients();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

type ServerOptions = {
  /** Models `model/list` advertises. */
  listed: string[];
  /** Models whose turns the account refuses once they run. */
  refused: string[];
  /** Stream text before refusing, as a turn that already produced output. */
  outputBeforeRefusal?: boolean;
  /**
   * `current`: `thread/revert` (codex-cli 0.177.3). `legacy`: only
   * `thread/rollback`, after `thread/read` shows the last turn.
   */
  history?: "current" | "legacy";
  /** Current runtime: `thread/revert` refuses (an ephemeral or legacy thread). */
  revertRefused?: boolean;
  /** Legacy runtime: what `thread/read` reports as the thread's last turn. */
  lastTurn?: "refused" | "earlier" | "unreadable";
};

// A real child process exercises JSON-RPC transport and the turn lifecycle.
// It never calls a model or executes a tool.
function fakeServer(options: ServerOptions) {
  const cwd = mkdtempSync(join(tmpdir(), "stave-turn-model-retry-"));
  directories.push(cwd);
  const executable = join(cwd, "codex");
  const receipts = join(cwd, "receipts.jsonl");
  writeFileSync(executable, `#!${process.execPath}
import { createInterface } from "node:readline";
import { appendFileSync } from "node:fs";
if (process.argv.includes("--version")) { console.log("codex-cli 0.177.1"); process.exit(0); }
const options = ${JSON.stringify(options)};
const send = (message) => console.log(JSON.stringify({ jsonrpc: "2.0", ...message }));
const record = (entry) => appendFileSync(${JSON.stringify(receipts)}, JSON.stringify(entry) + "\\n");
let turns = 0;
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (!m.method || m.id == null) return;
  if (["model/list", "thread/start", "thread/resume", "turn/start", "thread/read", "thread/rollback", "thread/revert"].includes(m.method)) {
    record({ method: m.method, model: m.params?.model, numTurns: m.params?.numTurns, beforeTurnId: m.params?.beforeTurnId });
  }
  const legacy = options.history === "legacy";
  const unknown = (method) => send({ id: m.id, error: { code: -32600, message: "Invalid request: unknown variant \`" + method + "\`, expected one of \`thread/start\`" } });
  if (m.method === "thread/revert") {
    if (legacy) return unknown(m.method);
    if (options.revertRefused) return send({ id: m.id, error: { code: -32600, message: "ephemeral threads do not support thread/revert" } });
  }
  if (m.method === "thread/rollback" && !legacy) return unknown(m.method);
  let result = {};
  if (m.method === "config/read") result = { config: {}, layers: [] };
  if (m.method === "configRequirements/read") result = { requirements: null };
  if (m.method === "account/read") result = { account: { type: "chatgpt" }, requiresOpenaiAuth: true };
  if (m.method === "model/list") result = { data: options.listed.map((id) => ({ id, model: id })), nextCursor: null };
  if (m.method === "thread/start" || m.method === "thread/resume") result = { thread: { id: "thread-1" }, model: m.params.model };
  if (m.method === "thread/read") {
    if (options.lastTurn === "unreadable") return send({ id: m.id, error: { code: -32603, message: "thread not loaded" } });
    const last = options.lastTurn === "earlier" ? "turn-0" : "turn-" + turns;
    result = { thread: { id: "thread-1", turns: [{ id: "turn-0", status: "completed" }, ...(last === "turn-0" ? [] : [{ id: last, status: "failed" }])] } };
  }
  if (m.method !== "turn/start") return send({ id: m.id, result });
  turns += 1;
  const turnId = "turn-" + turns;
  send({ id: m.id, result: { turn: { id: turnId } } });
  setTimeout(() => {
    if (options.refused.includes(m.params.model)) {
      const error = { message: "The '" + m.params.model + "' model is not supported when using Codex with a ChatGPT account.", codexErrorInfo: "modelNotFound" };
      if (options.outputBeforeRefusal) send({ method: "item/agentMessage/delta", params: { threadId: "thread-1", turnId, itemId: "msg-1", delta: "Partial answer" } });
      send({ method: "error", params: { threadId: "thread-1", turnId, error, willRetry: false } });
      return send({ method: "turn/completed", params: { threadId: "thread-1", turn: { id: turnId, status: "failed", error } } });
    }
    send({ method: "item/agentMessage/delta", params: { threadId: "thread-1", turnId, itemId: "msg-" + turnId, delta: "Done on " + m.params.model } });
    send({ method: "turn/completed", params: { threadId: "thread-1", turn: { id: turnId, status: "completed" } } });
  }, 5);
});
`);
  chmodSync(executable, 0o755);
  const requests = () => existsSync(receipts)
    ? readFileSync(receipts, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { method: string; model?: string; numTurns?: number; beforeTurnId?: string })
    : [];
  const historyEdits = () => requests().filter((entry) => entry.method === "thread/revert" || entry.method === "thread/rollback");
  return { cwd, executable, requests, historyEdits };
}

async function runTurn(server: ReturnType<typeof fakeServer>, taskId: string) {
  const events: BridgeEvent[] = [];
  let accepted = 0;
  await streamCodexWithAppServer({
    providerId: "codex", turnId: `stave-${taskId}`, cwd: server.cwd, taskId, prompt: "Work",
    runtimeOptions: { codexBinaryPath: server.executable, model: "gpt-6.3-astra" },
    onPromptAccepted: () => { accepted += 1; },
    onEvent: (event) => { events.push(event); },
  });
  return { events, accepted };
}

const errors = (events: BridgeEvent[]) => events.flatMap((event) => (event.type === "error" ? [event.message] : []));
const text = (events: BridgeEvent[]) => events.flatMap((event) => (event.type === "text" ? [event.text] : [])).join("");
const stopReason = (events: BridgeEvent[]) => events.flatMap((event) => (event.type === "done" ? [event.stop_reason] : [])).at(-1);
const turnModels = (server: ReturnType<typeof fakeServer>) =>
  server.requests().filter((entry) => entry.method === "turn/start").map((entry) => entry.model);

test("a listed GPT-6.3 Astra the account refuses reruns once on GPT-6.2 Astra without repeating the prompt", async () => {
  const server = fakeServer({ listed: ["gpt-6.3-astra", "gpt-6.2-astra"], refused: ["gpt-6.3-astra"] });
  const first = await runTurn(server, "astra-refused");

  expect(turnModels(server)).toEqual(["gpt-6.3-astra", "gpt-6.2-astra"]);
  // The refused turn leaves the thread before the rerun sends the prompt again.
  const methods = server.requests().map((entry) => entry.method);
  expect(server.historyEdits()).toEqual([{ method: "thread/revert", beforeTurnId: "turn-1" }]);
  expect(methods.indexOf("thread/revert")).toBeLessThan(methods.lastIndexOf("turn/start"));
  // The answer comes from the predecessor; the refusal itself is not shown.
  expect(text(first.events)).toBe("Done on gpt-6.2-astra");
  expect(errors(first.events)).toEqual([]);
  expect(stopReason(first.events)).toBeUndefined();
  expect(first.events.some((event) => event.type === "model_resolved" && event.resolvedModel === "gpt-6.2-astra")).toBe(true);
  expect(first.accepted).toBe(1);

  // The refusal is remembered: the next turn starts on the predecessor directly.
  const before = turnModels(server).length;
  const next = await runTurn(server, "astra-refused-next");
  expect(turnModels(server).slice(before)).toEqual(["gpt-6.2-astra"]);
  expect(text(next.events)).toBe("Done on gpt-6.2-astra");
});

test("a refused turn is reported, not rerun, when it already produced output or cannot leave the thread", async () => {
  for (const options of [
    { outputBeforeRefusal: true },
    { revertRefused: true },
    { history: "legacy" as const, lastTurn: "earlier" as const },
    { history: "legacy" as const, lastTurn: "unreadable" as const },
  ]) {
    const server = fakeServer({ listed: ["gpt-6.3-astra", "gpt-6.2-astra"], refused: ["gpt-6.3-astra"], ...options });
    const { events } = await runTurn(server, `astra-refused-${Object.values(options).join("-")}`);
    expect(turnModels(server)).toEqual(["gpt-6.3-astra"]);
    expect(server.historyEdits().filter((entry) => entry.method === "thread/rollback")).toEqual([]);
    expect(errors(events).join("\n")).toContain("'gpt-6.3-astra' model is not supported");
    expect(stopReason(events)).toBeDefined();
    disposeAllCodexAppServerClients();
  }
});

test("a runtime without thread/revert rolls back the refused turn once it is the last", async () => {
  const server = fakeServer({ listed: ["gpt-6.3-astra", "gpt-6.2-astra"], refused: ["gpt-6.3-astra"], history: "legacy" });
  const { events } = await runTurn(server, "astra-refused-legacy");
  expect(turnModels(server)).toEqual(["gpt-6.3-astra", "gpt-6.2-astra"]);
  const methods = server.requests().map((entry) => entry.method);
  expect(methods.indexOf("thread/read")).toBeGreaterThan(methods.indexOf("thread/revert"));
  expect(server.historyEdits().at(-1)).toEqual({ method: "thread/rollback", numTurns: 1 });
  expect(text(events)).toBe("Done on gpt-6.2-astra");
  expect(errors(events)).toEqual([]);
});

test("a rerun the account refuses too reports that refusal once", async () => {
  const server = fakeServer({ listed: ["gpt-6.3-astra", "gpt-6.2-astra"], refused: ["gpt-6.3-astra", "gpt-6.2-astra"] });
  const { events } = await runTurn(server, "astra-both-refused");
  expect(turnModels(server)).toEqual(["gpt-6.3-astra", "gpt-6.2-astra"]);
  expect(errors(events).filter((message) => message.includes("'gpt-6.2-astra' model is not supported")).length).toBeGreaterThan(0);
  expect(errors(events).some((message) => message.includes("'gpt-6.3-astra' model is not supported"))).toBe(false);
  expect(events.filter((event) => event.type === "done")).toHaveLength(1);
});
