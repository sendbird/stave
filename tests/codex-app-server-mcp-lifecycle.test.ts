import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { applyProviderTurnActivityEvents } from "@/lib/providers/turn-status";
import { summarizeWorkGraph } from "@/lib/work-graph/work-graph-tree";
import type {
  CanonicalConversationRequest,
  ProviderRuntimeOptions,
} from "@/lib/providers/provider.types";
import { createCodexWorkerActivityMapper } from "../electron/providers/codex-worker-activity";

const actualChildProcess = await import("node:child_process");

class FakeStream extends EventEmitter {
  setEncoding(_encoding: string) {}
}

type FakeScenario =
  "full-lifecycle" | "completed-only" | "native-collab" | "command-streaming" | "model-reroute" | "early-turn-notifications" | "delayed-abort-start" | "hung-abort-start" | "hung-postack-interrupt" | "hung-postack-interrupt-request" | "async-question";

class FakeChild extends EventEmitter {
  stdout = new FakeStream();
  stderr = new FakeStream();
  killed = false;
  private delayedTurnStartId: number | null = null;
  private turnStartCount = 0;
  get nativeThreadId() {
    if (this.scenario === "hung-postack-interrupt") return "thread-postack-ack";
    if (this.scenario === "hung-postack-interrupt-request") return "thread-postack-noack";
    return this.scenario === "hung-abort-start" ? "thread-hung" : "thread-1";
  }
  receivedMessages: Array<{
    id?: number;
    method?: string;
    params?: Record<string, unknown>;
  }> = [];

  constructor(
    private readonly scenario: FakeScenario,
    readonly spawnEnv: NodeJS.ProcessEnv,
  ) {
    super();
  }

  stdin = {
    write: (payload: string) => {
      const messages = payload
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map(
          (line) =>
            JSON.parse(line) as {
              id?: number;
              method?: string;
              params?: Record<string, unknown>;
            },
        );

      for (const message of messages) {
        this.receivedMessages.push(message);
        if (message.method === "initialize" && message.id != null) {
          this.emitResponse(message.id, { capabilities: {} });
          continue;
        }
        if (message.method === "account/read" && message.id != null) {
          this.emitResponse(message.id, {
            account: { type: "chatgpt" },
            requiresOpenaiAuth: true,
          });
          continue;
        }
        if (message.method === "config/read" && message.id != null) {
          const cwd = String(message.params?.cwd ?? process.cwd());
          this.emitResponse(message.id, {
            // `functions` and `slack` are declared servers; `codex_apps` is the
            // plugin runtime Codex registers on its own and which therefore has
            // no `mcp_servers` entry to switch off.
            config: { mcp_servers: { functions: {}, slack: {} } },
            origins: {},
            layers: [
              {
                name: {
                  type: "project",
                  dotCodexFolder: `${cwd}/.codex`,
                },
                config: {},
              },
            ],
          });
          continue;
        }
        if (
          (message.method === "thread/start" ||
            message.method === "thread/resume") &&
          message.id != null
        ) {
          this.emitResponse(message.id, { thread: { id: this.nativeThreadId }, ...(this.scenario === "model-reroute" ? { model: "gpt-5.6-sol" } : {}) });
          continue;
        }
        if (message.method === "mcpServerStatus/list" && message.id != null) {
          this.emitResponse(message.id, {
            data: [
              { name: "functions" },
              { name: "slack" },
              { name: "codex_apps" },
            ],
          });
          continue;
        }
        if (message.method === "turn/interrupt" && message.id != null) {
          if (this.scenario === "hung-postack-interrupt-request") continue;
          this.emitResponse(message.id, {});
          if (this.scenario === "delayed-abort-start" || this.scenario === "hung-abort-start") {
            queueMicrotask(() => this.emitJson({ jsonrpc: "2.0", method: "turn/completed", params: {
              threadId: "thread-1", turn: { id: "turn-1", status: "interrupted" },
            } }));
          }
          continue;
        }
        if (message.method === "thread/unsubscribe" && message.id != null) {
          this.emitResponse(message.id, { status: "unsubscribed" });
          continue;
        }
        if (message.method === "thread/delete" && message.id != null) {
          this.emitResponse(message.id, {});
          continue;
        }
        if (message.method === "thread/goal/get" && message.id != null) {
          this.emitResponse(message.id, { goal: null });
          continue;
        }
        if (message.method === "model/list" && message.id != null) {
          this.emitResponse(message.id, {
            data: [
              {
                id: "gpt-5.6-terra",
                model: "gpt-5.6-terra",
                isDefault: true,
                inputModalities: ["text", "image"],
              },
            ],
            nextCursor: null,
          });
          continue;
        }
        if (message.method === "turn/start" && message.id != null) {
          if (this.scenario === "hung-postack-interrupt" || this.scenario === "hung-postack-interrupt-request") {
            const turnId = `turn-${++this.turnStartCount}`;
            this.emitResponse(message.id, { turn: { id: turnId } });
            if (this.turnStartCount > 1) queueMicrotask(() => this.emitJson({
              jsonrpc: "2.0", method: "turn/completed", params: {
                threadId: this.nativeThreadId, turn: { id: turnId, status: "completed" },
              },
            }));
            continue;
          }
          if (this.scenario === "delayed-abort-start" || this.scenario === "hung-abort-start") {
            if (this.delayedTurnStartId === null) {
              this.delayedTurnStartId = message.id;
              continue;
            }
            this.emitResponse(message.id, { turn: { id: "turn-2" } });
            queueMicrotask(() => this.emitJson({ jsonrpc: "2.0", method: "turn/completed", params: {
              threadId: "thread-1", turn: { id: "turn-2", status: "completed" },
            } }));
            continue;
          }
          if (this.scenario === "early-turn-notifications") {
            for (const [turnId, delta] of [
              ["prior-turn", "STALE_TEXT"],
              ["turn-1", "CURRENT_TEXT"],
            ]) {
              this.emitJson({ jsonrpc: "2.0", method: "item/agentMessage/delta", params: {
                threadId: "thread-1", turnId, itemId: `message-${turnId}`, delta,
              } });
            }
            this.emitJson({ jsonrpc: "2.0", method: "turn/completed", params: {
              threadId: "thread-1", turn: { id: "prior-turn", status: "completed" },
            } });
          }
          this.emitResponse(message.id, { turn: { id: "turn-1" } });
          queueMicrotask(() => {
            if (this.scenario === "early-turn-notifications") {
              this.emitJson({ jsonrpc: "2.0", method: "turn/completed", params: {
                threadId: "thread-1", turn: { id: "turn-1", status: "completed" },
              } });
              return;
            }
            if (this.scenario === "native-collab") {
              this.emitCollabLifecycle();
              return;
            }
            if (this.scenario === "command-streaming") {
              this.emitCommandStreamingLifecycle();
              return;
            }
            if (this.scenario === "async-question") {
              // request_user_input_async returns at once; the turn keeps going.
              for (const item of [
                { id: "call_async_1", type: "agentMessage", delivery: "async", text: "Which scope?\n- Focused\n- Full",
                  questions: [{ title: "Which scope?", options: ["Focused", "Full"] }] },
                { id: "message-after-question", type: "agentMessage", text: "Continuing meanwhile." },
              ]) {
                this.emitJson({ jsonrpc: "2.0", method: "item/completed", params: { threadId: "thread-1", turnId: "turn-1", item } });
              }
              this.emitJson({ jsonrpc: "2.0", method: "turn/completed", params: {
                threadId: "thread-1", turn: { id: "turn-1", status: "completed" },
              } });
              return;
            }
            if (this.scenario === "model-reroute") {
              for (const [threadId, turnId, toModel] of [
                ["other-thread", "turn-1", "wrong-thread-model"],
                ["thread-1", "other-turn", "wrong-turn-model"],
                ["thread-1", "turn-1", "gpt-6-astra"],
              ]) {
                this.emitJson({ jsonrpc: "2.0", method: "model/rerouted", params: {
                  threadId, turnId, fromModel: "gpt-5.6-sol", toModel,
                  reason: "highRiskCyberActivity",
                } });
              }
            }
            this.emitMcpLifecycle();
          });
        }
      }

      return true;
    },
  };

  kill() {
    this.killed = true;
    return true;
  }

  acknowledgeDelayedTurnStart() {
    if (this.delayedTurnStartId === null) throw new Error("No delayed turn/start request");
    this.emitResponse(this.delayedTurnStartId, { turn: { id: "turn-1" } });
  }

  private emitResponse(id: number, result: unknown) {
    this.emitJson({ jsonrpc: "2.0", id, result });
  }

  private emitMcpLifecycle() {
    const item = {
      id: "mcp-item-1",
      type: "mcpToolCall",
      server: "functions",
      tool: "collaboration.spawn_agent",
      arguments: {
        task_name: "inspect_runtime",
        message: "Inspect the Codex runtime",
      },
      status: "inProgress",
    };
    const envelope = {
      threadId: "thread-1",
      turnId: "turn-1",
    };

    if (this.scenario === "full-lifecycle") {
      this.emitJson({
        jsonrpc: "2.0",
        method: "item/started",
        params: { ...envelope, item, startedAtMs: 1 },
      });
      // Replayed starts must not create duplicate activity rows/events.
      this.emitJson({
        jsonrpc: "2.0",
        method: "item/started",
        params: { ...envelope, item, startedAtMs: 1 },
      });
      this.emitJson({
        jsonrpc: "2.0",
        method: "item/mcpToolCall/progress",
        params: {
          ...envelope,
          itemId: item.id,
          message: "Agent is inspecting the runtime",
        },
      });
    }

    this.emitJson({
      jsonrpc: "2.0",
      method: "item/completed",
      params: {
        ...envelope,
        item: {
          ...item,
          startedAtMs: this.scenario === "completed-only" ? 0 : null,
          status: "completed",
          result: { content: [{ type: "text", text: "Inspection complete" }] },
        },
        completedAtMs: 2,
      },
    });
    this.emitJson({
      jsonrpc: "2.0",
      method: "turn/completed",
      params: {
        ...envelope,
        turn: { id: "turn-1", status: "completed" },
      },
    });
  }

  private emitCommandStreamingLifecycle() {
    const envelope = { threadId: "thread-1", turnId: "turn-1" };
    const item = {
      id: "cmd-item-1",
      type: "commandExecution",
      command: "rg --files-with-matches TODO",
    };
    this.emitJson({
      jsonrpc: "2.0",
      method: "item/started",
      params: { ...envelope, item, startedAtMs: 1 },
    });
    // A replayed start must not open the command twice.
    this.emitJson({
      jsonrpc: "2.0",
      method: "item/started",
      params: { ...envelope, item, startedAtMs: 1 },
    });
    this.emitJson({
      jsonrpc: "2.0",
      method: "item/commandExecution/outputDelta",
      params: { ...envelope, itemId: item.id, delta: "src/app.ts\n" },
    });
    this.emitJson({
      jsonrpc: "2.0",
      method: "thread/tokenUsage/updated",
      params: {
        ...envelope,
        tokenUsage: {
          total: { inputTokens: 120, outputTokens: 30, cachedInputTokens: 90 },
          last: { inputTokens: 120, outputTokens: 30, cachedInputTokens: 90 },
        },
      },
    });
    this.emitJson({
      jsonrpc: "2.0",
      method: "item/completed",
      params: {
        ...envelope,
        item: {
          ...item,
          status: "completed",
          aggregatedOutput: "src/app.ts\nsrc/store.ts\n",
        },
        completedAtMs: 2,
      },
    });
    // The turn's second model request: `last` covers only this one.
    this.emitJson({
      jsonrpc: "2.0",
      method: "thread/tokenUsage/updated",
      params: {
        ...envelope,
        tokenUsage: {
          total: { inputTokens: 300, outputTokens: 70, cachedInputTokens: 250 },
          last: { inputTokens: 180, outputTokens: 40, cachedInputTokens: 160 },
        },
      },
    });
    this.emitJson({
      jsonrpc: "2.0",
      method: "turn/completed",
      params: {
        ...envelope,
        turn: { id: "turn-1", status: "completed" },
      },
    });
  }

  private emitCollabLifecycle() {
    const envelope = { threadId: "thread-1", turnId: "turn-1" };
    const item = {
      id: "collab-item-1",
      type: "subAgentActivity",
      kind: "started",
      agentThreadId: "thread-worker-1",
      agentPath: "/root/terra_ack",
    };
    this.emitJson({
      jsonrpc: "2.0",
      method: "item/started",
      params: { ...envelope, item, startedAtMs: 1 },
    });
    this.emitJson({
      jsonrpc: "2.0",
      method: "item/completed",
      params: { ...envelope, item, completedAtMs: 2 },
    });
    this.emitJson({
      jsonrpc: "2.0",
      method: "item/completed",
      params: {
        threadId: "thread-worker-1",
        turnId: "turn-worker-1",
        item: {
          id: "worker-progress-1",
          type: "agentMessage",
          phase: "commentary",
          text: "Checking the requested result",
        },
      },
    });
    this.emitJson({
      jsonrpc: "2.0",
      method: "item/completed",
      params: {
        threadId: "thread-worker-1",
        turnId: "turn-worker-1",
        item: {
          id: "worker-message-1",
          type: "agentMessage",
          phase: "final_answer",
          text: "WORKER_TERRA_OK",
        },
      },
    });
    this.emitJson({
      jsonrpc: "2.0",
      method: "turn/completed",
      params: {
        ...envelope,
        turn: { id: "turn-1", status: "completed" },
      },
    });
  }

  private emitJson(message: unknown) {
    this.stdout.emit("data", `${JSON.stringify(message)}\n`);
  }
}

let nextScenario: FakeScenario = "full-lifecycle";
let nextBoundSecretEnv: Record<string, string> = {};
let resolvedSecretRequestCount = 0;
const fakeChildren: FakeChild[] = [];
const tempDirectories: string[] = [];

mock.module("../electron/main/browser/secret-service", () => ({
  resolveSecretEnvForIds: async () => ({ env: {}, skipped: [] }),
  resolveBoundSecretEnv: async () => {
    resolvedSecretRequestCount += 1;
    return { ...nextBoundSecretEnv };
  },
}));

mock.module("node:child_process", () => ({
  ...actualChildProcess,
  spawn: (
    _command: string,
    _args: string[],
    options?: { env?: NodeJS.ProcessEnv },
  ) => {
    const child = new FakeChild(nextScenario, options?.env ?? {});
    fakeChildren.push(child);
    return child;
  },
}));

afterEach(async () => {
  nextScenario = "full-lifecycle";
  nextBoundSecretEnv = {};
  resolvedSecretRequestCount = 0;
  fakeChildren.length = 0;
  mock.restore();
  await Promise.all(
    tempDirectories.splice(0).map((directory) =>
      rm(directory, {
        recursive: true,
        force: true,
      }),
    ),
  );
});

const DEFAULT_SCENARIO_EVENT_TYPES = [
  "tool",
  "subagent_progress",
  "tool_result",
];

test("native account clients isolate processes and reject removed registrations before reuse", async () => {
  const runtime = await import("../electron/providers/codex-app-server-runtime");
  const { ProviderAccountRegistry } = await import("../electron/provider-accounts/registry");
  const directory = await mkdtemp(path.join(tmpdir(), "stave-account-clients-"));
  tempDirectories.push(directory);
  const previous = process.env.STAVE_USER_DATA_PATH;
  process.env.STAVE_USER_DATA_PATH = directory;
  try {
    const registry = new ProviderAccountRegistry(directory);
    const a = registry.create({ providerId: "codex", label: "Account A" });
    const b = registry.create({ providerId: "codex", label: "Account B" });
    const clientFor = (profileId: string) => runtime.getCodexAppServerClientFromRuntimeOptions({ runtimeOptions: { codexBinaryPath: process.execPath, codexAccountProfileId: profileId } });
    const first = clientFor(a.id);
    const second = clientFor(b.id);
    expect(first).not.toBe(second);
    expect(clientFor(a.id)).toBe(first);
    await Promise.all([first.request("account/read", {}), second.request("account/read", {})]);
    expect(new Set(fakeChildren.map((child) => child.spawnEnv.CODEX_HOME))).toEqual(new Set([a.configDirectory, b.configDirectory]));
    const { currentProviderAccountId } = await import("../electron/provider-accounts/runtime-scope");
    const observed: string[] = [];
    const unsubscribe = first.subscribe(() => observed.push(currentProviderAccountId("codex")));
    fakeChildren.find((child) => child.spawnEnv.CODEX_HOME === a.configDirectory)!.stdout.emit("data", JSON.stringify({ jsonrpc: "2.0", method: "account/rateLimits/updated", params: {} }) + "\n");
    unsubscribe();
    expect(observed).toEqual([a.id]);
    registry.remove({ providerId: "codex", id: a.id });
    expect(() => clientFor(a.id)).toThrow();
    expect(clientFor(b.id)).toBe(second);
  } finally {
    runtime.disposeAllCodexAppServerClients();
    if (previous === undefined) delete process.env.STAVE_USER_DATA_PATH;
    else process.env.STAVE_USER_DATA_PATH = previous;
  }
});

test("an account's App Server restarts with a shell value another account's refresh already re-read", async () => {
  if (process.platform === "win32") return;
  const runtime = await import("../electron/providers/codex-app-server-runtime");
  const { refreshMcpLoginShellEnv } = await import("../electron/providers/cli-path-env");
  const { __resetExecutablePathCachesForTests } = await import("../electron/providers/executable-path");
  const { ProviderAccountRegistry } = await import("../electron/provider-accounts/registry");
  const directory = await mkdtemp(path.join(tmpdir(), "stave-account-shell-env-"));
  tempDirectories.push(directory);
  // A login shell that sources a profile the test edits; HOME and ZDOTDIR keep
  // the fallback system shells away from the developer's real dotfiles.
  const profilePath = path.join(directory, "profile");
  const shellPath = path.join(directory, "login-shell");
  await writeFile(profilePath, "export SLACK_OAUTH_TOKEN=old-value\n");
  await writeFile(shellPath, `#!/bin/sh\n. '${profilePath}'\nexec /bin/sh -c "$2"\n`, { mode: 0o755 });
  const keys = ["STAVE_USER_DATA_PATH", "SHELL", "HOME", "ZDOTDIR", "SLACK_OAUTH_TOKEN"] as const;
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, { STAVE_USER_DATA_PATH: directory, SHELL: shellPath, HOME: directory, ZDOTDIR: directory });
  delete process.env.SLACK_OAUTH_TOKEN;
  __resetExecutablePathCachesForTests();
  try {
    const registry = new ProviderAccountRegistry(directory);
    const a = registry.create({ providerId: "codex", label: "Account A" });
    const b = registry.create({ providerId: "codex", label: "Account B" });
    const runtimeOptions = (profileId: string) => ({ codexBinaryPath: process.execPath, codexAccountProfileId: profileId });
    const clientFor = (profileId: string) => runtime.getCodexAppServerClientFromRuntimeOptions({ runtimeOptions: runtimeOptions(profileId) });
    const refresh = (profileId: string) => refreshMcpLoginShellEnv({ provider: "codex", executablePath: process.execPath, accountProfileId: profileId });
    const firstB = clientFor(b.id);
    await Promise.all([clientFor(a.id).request("account/read", {}), firstB.request("account/read", {})]);
    expect(fakeChildren.map((child) => child.spawnEnv.SLACK_OAUTH_TOKEN)).toEqual(["old-value", "old-value"]);
    // Nothing re-read yet: the running process is reused, not restarted.
    expect(clientFor(b.id)).toBe(firstB);

    await writeFile(profilePath, "export SLACK_OAUTH_TOKEN=new-value\n");
    expect(await refresh(a.id)).toEqual(["SLACK_OAUTH_TOKEN"]);
    // The shared cache already holds the new value, so B's own refresh changes nothing.
    expect(await refresh(b.id)).toEqual([]);

    const nextB = clientFor(b.id);
    expect(nextB).not.toBe(firstB);
    await nextB.request("account/read", {});
    expect(fakeChildren.find((child) => child.spawnEnv.CODEX_HOME === b.configDirectory)?.killed).toBe(true);
    expect(fakeChildren.at(-1)?.spawnEnv.SLACK_OAUTH_TOKEN).toBe("new-value");
    expect(clientFor(b.id)).toBe(nextB);
  } finally {
    runtime.disposeAllCodexAppServerClients();
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    __resetExecutablePathCachesForTests();
  }
});

async function awaitUnrefDeadline<T>(promise: Promise<T>): Promise<T> {
  // The runtime timer is unref'd; keep this fake process test alive until it fires.
  const keepAlive = setInterval(() => {}, 100);
  try {
    return await promise;
  } finally {
    clearInterval(keepAlive);
  }
}

async function streamScenario(
  scenario: FakeScenario,
  runtimeOptions: ProviderRuntimeOptions = {},
  eventTypes: string[] = DEFAULT_SCENARIO_EVENT_TYPES,
) {
  nextScenario = scenario;
  const runtime = await import(
    `../electron/providers/codex-app-server-runtime?mcp-lifecycle-test=${Date.now()}-${Math.random()}`
  );
  const events = await runtime.streamCodexWithAppServer({
    providerId: "codex",
    taskId: `task-${scenario}`,
    prompt: "Inspect the runtime",
    cwd: process.cwd(),
    runtimeOptions: {
      codexBinaryPath: `/tmp/fake-codex-${scenario}`,
      ...runtimeOptions,
    },
  });
  return (events ?? []).filter((event) => eventTypes.includes(event.type));
}

describe("Codex App Server MCP lifecycle mapping", () => {
  test("an async question becomes one preselected card and keeps its text as turn output", async () => {
    const events = await streamScenario("async-question", {}, ["user_input", "text", "done"]);
    expect(events.filter((event) => event.type === "user_input")).toEqual([{
      type: "user_input", delivery: "async", requestId: "codex-async:call_async_1", toolName: "request_user_input_async",
      questions: [{ key: "question-0", question: "Which scope?", header: "", allowCustom: true, defaultValue: "Focused",
        options: [{ label: "Focused", description: "" }, { label: "Full", description: "" }] }],
    }]);
    // The text still counts as the turn's response (receipts, history); the
    // trace hides the segment whose id matches the card.
    expect(events.filter((event) => event.type === "text").map((event) => [event.text, event.segmentId])).toEqual([
      ["Which scope?\n- Focused\n- Full", "call_async_1"],
      ["Continuing meanwhile.", "message-after-question"],
    ]);
    expect(events.at(-1)).toMatchObject({ type: "done" });
  });

  test("routes pre-ack text and completion to the acknowledged turn", async () => {
    nextScenario = "early-turn-notifications";
    const runtime = await import(
      `../electron/providers/codex-app-server-runtime?early-turn=${Date.now()}-${Math.random()}`
    );
    const events = await runtime.streamCodexWithAppServer({
      providerId: "codex",
      taskId: "task-early-turn",
      prompt: "Current turn",
      cwd: process.cwd(),
      runtimeOptions: { codexBinaryPath: "/tmp/fake-codex-early-turn" },
    });
    expect(events?.filter((event) => event.type === "text").map((event) => event.text)).toEqual(["CURRENT_TEXT"]);
    expect(events?.findIndex((event) => event.type === "provider_turn")).toBeLessThan(
      events!.findIndex((event) => event.type === "text"),
    );
    expect(events?.filter((event) => event.type === "done")).toHaveLength(1);
  });

  test("does not submit a turn when cancellation preceded abort registration", async () => {
    const runtime = await import(
      `../electron/providers/codex-app-server-runtime?prestart-abort=${Date.now()}-${Math.random()}`
    );
    const events = await runtime.streamCodexWithAppServer({
      providerId: "codex",
      taskId: "task-prestart-abort",
      prompt: "A canceled prompt must not reach turn/start",
      cwd: process.cwd(),
      runtimeOptions: { codexBinaryPath: "/tmp/fake-codex-prestart-abort" },
      registerAbort: (aborter) => aborter(),
    });
    expect(fakeChildren.at(-1)?.receivedMessages.some((message) =>
      message.method === "turn/start"
    )).toBe(false);
    expect(events?.some((event) => event.type === "done" &&
      event.stop_reason === "user_abort"
    )).toBe(true);
  });

  test("waits for a delayed interrupted start to finish before resuming its thread", async () => {
    nextScenario = "delayed-abort-start";
    const runtime = await import(
      `../electron/providers/codex-app-server-runtime?delayed-abort=${Date.now()}-${Math.random()}`
    );
    const args = {
      providerId: "codex" as const,
      taskId: "task-delayed-abort",
      cwd: process.cwd(),
      runtimeOptions: { codexBinaryPath: "/tmp/fake-codex-delayed-abort" },
    };
    let aborter: (() => void) | null = null;
    try {
      const first = runtime.streamCodexWithAppServer({
        ...args,
        prompt: "Cancel before turn/start is acknowledged",
        registerAbort: (callback) => { aborter = callback; },
      });
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (fakeChildren.at(-1)?.receivedMessages.some((message) => message.method === "turn/start")) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(aborter).toBeFunction();
      aborter!();
      const second = runtime.streamCodexWithAppServer({ ...args, prompt: "Next turn" });
      await new Promise((resolve) => setTimeout(resolve, 30));
      const child = fakeChildren.at(-1)!;
      expect(child.receivedMessages.some((message) => message.method === "thread/resume")).toBe(false);
      child.acknowledgeDelayedTurnStart();
      const [cancelEvents, retryEvents] = await Promise.all([first, second]);
      const methods = child.receivedMessages.map((message) => message.method);
      expect(methods.indexOf("turn/interrupt")).toBeLessThan(methods.indexOf("thread/resume"));
      expect(cancelEvents?.some((event) => event.type === "done" && event.stop_reason === "user_abort")).toBe(true);
      expect(retryEvents?.some((event) => event.type === "done")).toBe(true);
    } finally {
      runtime.disposeAllCodexAppServerClients();
    }
  }, 15_000);

  test("quarantines a turn whose start never settles and rejects explicit resume", async () => {
    nextScenario = "hung-abort-start";
    const runtime = await import(
      `../electron/providers/codex-app-server-runtime?timed-out-abort=${Date.now()}-${Math.random()}`
    );
    const args = {
      providerId: "codex" as const,
      taskId: "task-timed-out-abort",
      cwd: process.cwd(),
      runtimeOptions: { codexBinaryPath: "/tmp/fake-codex-timed-out-abort" },
    };
    let aborter: (() => void) | null = null;
    try {
      const first = runtime.streamCodexWithAppServer({
        ...args,
        prompt: "Cancel a hung turn/start",
        registerAbort: (callback) => { aborter = callback; },
      });
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (fakeChildren.at(-1)?.receivedMessages.some((message) => message.method === "turn/start")) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(aborter).toBeFunction();
      aborter!();
      const cancelEvents = await awaitUnrefDeadline(first);
      expect(cancelEvents?.some((event) => event.type === "done" && event.stop_reason === "user_abort")).toBe(true);
      const retryEvents = await runtime.streamCodexWithAppServer({
        ...args,
        prompt: "Unsafe explicit resume",
        runtimeOptions: { ...args.runtimeOptions, codexResumeThreadId: "thread-hung" },
      });
      expect(retryEvents?.some((event) => event.type === "error" &&
        event.message.includes("Previous Codex turn is still stopping"))).toBe(true);
      expect(fakeChildren.at(-1)?.receivedMessages.filter((message) =>
        message.method === "turn/start")).toHaveLength(1);
    } finally {
      runtime.disposeAllCodexAppServerClients();
    }
  }, 20_000);

  for (const scenario of ["hung-postack-interrupt", "hung-postack-interrupt-request"] as const) {
    test(`quarantines a post-ack turn when ${scenario} never completes natively`, async () => {
      nextScenario = scenario;
      const runtime = await import(
        `../electron/providers/codex-app-server-runtime?postack-interrupt=${Date.now()}-${Math.random()}`
      );
      const args = {
        providerId: "codex" as const,
        taskId: `task-${scenario}`,
        cwd: process.cwd(),
        runtimeOptions: { codexBinaryPath: `/tmp/fake-codex-${scenario}` },
      };
      let aborter: (() => void) | null = null;
      try {
        const first = await awaitUnrefDeadline(runtime.streamCodexWithAppServer({
          ...args,
          prompt: "Stop after turn/start acknowledges",
          registerAbort: (callback) => { aborter = callback; },
          onEvent: (event) => {
            if (event.type === "provider_turn") aborter?.();
          },
        }));
        expect(first?.some((event) => event.type === "done" && event.stop_reason === "user_abort")).toBe(true);
        const sessionId = fakeChildren.at(-1)!.nativeThreadId;
        const retry = await runtime.streamCodexWithAppServer({
          ...args,
          prompt: "Unsafe explicit resume after unresolved post-ack interrupt",
          runtimeOptions: { ...args.runtimeOptions, codexResumeThreadId: sessionId },
        });
        expect(retry?.some((event) => event.type === "error" &&
          event.message.includes("Previous Codex turn is still stopping"))).toBe(true);
        expect(fakeChildren.at(-1)?.receivedMessages.filter((message) =>
          message.method === "thread/resume")).toHaveLength(0);
      } finally {
        runtime.disposeAllCodexAppServerClients();
      }
    }, 20_000);
  }

  test("releases idle threads, retires the process, and resumes the same persisted thread", async () => {
    const timers = new Map<
      ReturnType<typeof setTimeout>,
      { callback: () => void; delay: number }
    >();
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const setTimeoutSpy = spyOn(globalThis, "setTimeout").mockImplementation(((
      callback: () => void,
      delay: number,
      ...args: unknown[]
    ) => {
      const timer = originalSetTimeout(callback, delay, ...args);
      if (delay === 60_000 || delay === 300_000)
        timers.set(timer, { callback, delay });
      return timer;
    }) as typeof setTimeout);
    const clearTimeoutSpy = spyOn(
      globalThis,
      "clearTimeout",
    ).mockImplementation((timer) => {
      timers.delete(timer as ReturnType<typeof setTimeout>);
      originalClearTimeout(timer);
    });
    const expire = async (delay: number) => {
      for (const [timer, item] of [...timers]) {
        if (item.delay !== delay) continue;
        clearTimeout(timer);
        item.callback();
      }
      await Bun.sleep(0);
    };
    const runtime = await import(
      `../electron/providers/codex-app-server-runtime?idle-test=${Math.random()}`
    );
    const stream = () =>
      runtime.streamCodexWithAppServer({
        providerId: "codex",
        taskId: "idle-task",
        prompt: "Inspect",
        cwd: process.cwd(),
        runtimeOptions: { codexBinaryPath: "/tmp/fake-codex-idle" },
      });
    try {
      await stream();
      const first = fakeChildren[0]!;
      expect(first.killed).toBe(false);
      await expire(60_000);
      expect(
        first.receivedMessages.some(
          (m) =>
            m.method === "thread/unsubscribe" &&
            m.params?.threadId === "thread-1",
        ),
      ).toBe(true);
      first.stdout.emit(
        "data",
        JSON.stringify({
          method: "turn/started",
          params: { threadId: "review-thread", turn: { id: "review-turn" } },
        }) + "\n",
      );
      await expire(300_000);
      expect(first.killed).toBe(false);
      first.stdout.emit(
        "data",
        JSON.stringify({
          method: "turn/completed",
          params: {
            threadId: "review-thread",
            turn: { id: "review-turn", status: "completed" },
          },
        }) + "\n",
      );
      await expire(300_000);
      expect(first.killed).toBe(true);
      await stream();
      expect(fakeChildren).toHaveLength(2);
      expect(
        fakeChildren[1]!.receivedMessages.some(
          (m) =>
            m.method === "thread/resume" && m.params?.threadId === "thread-1",
        ),
      ).toBe(true);
    } finally {
      runtime.disposeAllCodexAppServerClients();
      for (const timer of timers.keys()) clearTimeout(timer);
      setTimeoutSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
    }
  });

  test("sends current attachments as native image inputs", async () => {
    const runtime = await import(
      `../electron/providers/codex-app-server-runtime?native-image-test=${Date.now()}-${Math.random()}`
    );
    const conversation: CanonicalConversationRequest = {
      target: { providerId: "codex", model: "gpt-5.6-terra" },
      mode: "chat",
      history: [],
      input: {
        role: "user",
        providerId: "user",
        content: "Inspect the images.",
        parts: [{ type: "text", text: "Inspect the images." }],
      },
      contextParts: [
        {
          type: "file_context",
          filePath: "screenshots/result.png",
          content: "[Workspace image attached by path.]",
          language: "image",
        },
        {
          type: "image_context",
          dataUrl: "data:image/webp;base64,aW1hZ2U=",
          label: "clipboard.webp",
          mimeType: "image/webp",
        },
      ],
    };

    await runtime.streamCodexWithAppServer({
      providerId: "codex",
      taskId: "task-native-image",
      prompt: "fallback prompt",
      conversation,
      cwd: process.cwd(),
      runtimeOptions: {
        codexBinaryPath: "/tmp/fake-codex-native-image",
        model: "gpt-5.6-terra",
      },
    });

    const child = fakeChildren.at(-1);
    const turnStart = child?.receivedMessages.find(
      (message) => message.method === "turn/start",
    );
    const input = turnStart?.params?.input as Array<Record<string, unknown>>;
    expect(
      child?.receivedMessages.some(
        (message) => message.method === "model/list",
      ),
    ).toBe(true);
    expect(input).toEqual([
      expect.objectContaining({
        type: "text",
        text: expect.not.stringContaining("aW1hZ2U="),
      }),
      {
        type: "localImage",
        path: path.join(process.cwd(), "screenshots/result.png"),
        detail: "original",
      },
      {
        type: "image",
        url: "data:image/webp;base64,aW1hZ2U=",
        detail: "original",
      },
    ]);
  }, 15_000);

  test("emits MCP input at item start, then progress and one completion", async () => {
    const events = await streamScenario("full-lifecycle");
    // Read the stamps before any matcher touches the objects.
    const startedAt = (events[0] as { startedAt?: unknown }).startedAt;
    const completedAt = (events[2] as { completedAt?: unknown }).completedAt;
    expect(startedAt).toBe(1);
    expect(completedAt).toBe(2);

    expect(events).toEqual([
      {
        type: "tool",
        toolUseId: "mcp-item-1",
        toolName: "functions:collaboration.spawn_agent",
        input:
          '{"task_name":"inspect_runtime","message":"Inspect the Codex runtime"}',
        state: "input-available",
        // The runtime stamps when it saw the call start and finish.
        startedAt: expect.any(Number),
      },
      {
        type: "subagent_progress",
        toolUseId: "mcp-item-1",
        content: "Agent is inspecting the runtime",
      },
      {
        type: "tool_result",
        tool_use_id: "mcp-item-1",
        output: '{"content":[{"type":"text","text":"Inspection complete"}]}',
        completedAt: expect.any(Number),
      },
    ]);
    // An MCP progress notification carries no child thread identity, so the
    // item id must never be reused as an agent id.
    expect(events[1]).not.toHaveProperty("agentId");

    const activity = applyProviderTurnActivityEvents({
      activityByTask: {},
      taskId: "task-full-lifecycle",
      turnId: "turn-1",
      providerId: "codex",
      now: 1_000,
      events,
    });
    expect(
      activity["task-full-lifecycle"]?.workItemsById["mcp-item-1"],
    ).toMatchObject({
      kind: "subagent",
      title: "inspect_runtime",
      detail: "Inspection complete",
      status: "completed",
    });
    // The agentless MCP progress ping must not mint a phantom agent node in
    // the work graph: nothing would ever settle it, so every MCP-heavy turn
    // would show perpetual "running" agents and inflate the Bridge count. The
    // spawn call itself is the only agent this fan-out has.
    const workGraph = activity["task-full-lifecycle"]!.workGraph;
    const summary = summarizeWorkGraph(workGraph);
    expect(summary.totalCount).toBe(1);
    expect(summary.runningCount).toBe(0);
  }, 15_000);

  test("keeps the completed-only MCP fallback mapping", async () => {
    const events = await streamScenario("completed-only");
    expect(events[0]).toMatchObject({ startedAt: 0 });
    expect(events[1]).toMatchObject({ completedAt: 2 });

    expect(events.map((event) => event.type)).toEqual(["tool", "tool_result"]);
    expect(events[0]).toMatchObject({
      type: "tool",
      toolUseId: "mcp-item-1",
      toolName: "functions:collaboration.spawn_agent",
      state: "input-available",
    });
  });

  test("opens a command at item start so its streamed output is not dropped", async () => {
    const events = await streamScenario("command-streaming", {}, [
      "tool",
      "tool_result",
      "usage",
    ]);

    // One opener only: the replayed `item/started` and the later
    // `item/completed` must not re-announce a command already in flight.
    const toolEvents = events.filter((event) => event.type === "tool");
    expect(toolEvents).toEqual([
      {
        type: "tool",
        toolUseId: "cmd-item-1",
        toolName: "bash",
        input: "rg --files-with-matches TODO",
        state: "input-available",
        startedAt: expect.any(Number),
      },
    ]);
    // Streamed chunks are not an ending; the completed result is.
    const results = events.filter((event) => event.type === "tool_result");
    expect(results.at(0)).not.toHaveProperty("completedAt");
    expect(results.at(-1)).toHaveProperty("completedAt");
    expect(events.map((event) => event.type)).toEqual([
      "tool",
      "tool_result",
      "usage",
      "tool_result",
      "usage",
    ]);
    expect(events[1]).toMatchObject({
      type: "tool_result",
      tool_use_id: "cmd-item-1",
      output: "src/app.ts\n",
      isPartial: true,
    });
    // Token usage lands while the turn is still running instead of only at
    // `turn/completed`, so the Usage metric is live rather than blank. These
    // notifications arrive before `turn/start` resolves and are replayed, so
    // the live value already covers everything the client recorded.
    // The turn records both model requests, not just the last one.
    for (const usage of [events[2], events[4]]) expect(usage).toMatchObject({
      type: "usage",
      inputTokens: 300,
      outputTokens: 70,
      cacheReadTokens: 250,
    });

    // The partial result now has a work item to attach to, so a long-running
    // command is visible in Turn Activity while it runs.
    const midFlight = applyProviderTurnActivityEvents({
      activityByTask: {},
      taskId: "task-command-streaming",
      turnId: "turn-1",
      providerId: "codex",
      now: 1_000,
      events: events.slice(0, 2),
    });
    expect(
      midFlight["task-command-streaming"]?.workItemsById["cmd-item-1"],
    ).toMatchObject({
      kind: "tool",
      status: "running",
    });

    const settled = applyProviderTurnActivityEvents({
      activityByTask: {},
      taskId: "task-command-streaming",
      turnId: "turn-1",
      providerId: "codex",
      now: 1_000,
      events,
    });
    expect(
      settled["task-command-streaming"]?.workItemsById["cmd-item-1"],
    ).toMatchObject({ status: "completed" });
  }, 15_000);

  test("uses an ephemeral read-only thread and disables every MCP server for secondary execution", async () => {
    nextScenario = "completed-only";
    nextBoundSecretEnv = {
      STAVE_TEST_BOUND_MCP_TOKEN: "must-not-reach-secondary",
    };
    const runtime = await import(
      `../electron/providers/codex-app-server-runtime?secondary-policy-test=${Date.now()}-${Math.random()}`
    );

    await runtime.streamCodexWithAppServer({
      providerId: "codex",
      taskId: "secondary:execution-1",
      executionPolicy: "secondary-read-only",
      prompt: "Inspect the runtime",
      cwd: process.cwd(),
      runtimeOptions: {
        codexBinaryPath: "/tmp/fake-codex-secondary",
        codexApprovalPolicy: "on-request",
        codexFileAccess: "danger-full-access",
        codexNetworkAccess: true,
        codexWebSearch: "live",
        boundSecretIds: ["00000000-0000-4000-8000-000000000001"],
      },
    });

    const child = fakeChildren[0]!;
    expect(resolvedSecretRequestCount).toBe(0);
    expect(child.spawnEnv.STAVE_TEST_BOUND_MCP_TOKEN).toBe(
      process.env.STAVE_TEST_BOUND_MCP_TOKEN,
    );
    expect(
      child.receivedMessages.some(
        (message) => message.method === "config/read",
      ),
    ).toBe(true);
    const threadStart = child.receivedMessages.find(
      (message) => message.method === "thread/start",
    );
    const turnStart = child.receivedMessages.find(
      (message) => message.method === "turn/start",
    );

    // The names come from `config/read {cwd}` alone. The catalog answers for
    // the App Server's own directory and takes no cwd, so gating on it dropped
    // every project-scoped server from the disable set.
    expect(
      child.receivedMessages.some(
        (message) => message.method === "mcpServerStatus/list",
      ),
    ).toBe(false);
    expect(
      child.receivedMessages.some(
        (message) => message.method === "thread/resume",
      ),
    ).toBe(false);
    expect(threadStart?.params).toMatchObject({
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "never",
      config: {
        network_access: false,
        web_search: "disabled",
        // Nested value, not `mcp_servers."slack".enabled`: Codex takes each
        // dotted key segment literally, so a quoted one invents a server with
        // no transport and the whole config load fails.
        mcp_servers: {
          functions: { enabled: false },
          slack: { enabled: false },
        },
        // `codex_apps` has no config entry, so naming it would be that same
        // transport-less table. The feature it comes from is turned off instead.
        "features.apps": false,
      },
    });
    expect(
      Object.keys(
        (threadStart?.params as { config?: Record<string, unknown> })?.config ??
          {},
      ).filter((key) => key.startsWith("mcp_servers")),
    ).toEqual(["mcp_servers"]);
    expect(turnStart?.params).toMatchObject({
      approvalPolicy: "never",
      sandboxPolicy: {
        type: "readOnly",
        networkAccess: false,
      },
    });
    expect(
      child.receivedMessages.some(
        (message) => message.method === "thread/delete",
      ),
    ).toBe(true);
  });

  test("scopes bound secrets to a disposable App Server process for MCP auth", async () => {
    const envName = "STAVE_TEST_BOUND_MCP_TOKEN";
    const secretValue = "test-only-mcp-token";
    nextScenario = "completed-only";
    nextBoundSecretEnv = { [envName]: secretValue };
    const runtime = await import(
      `../electron/providers/codex-app-server-runtime?secret-mcp-env-test=${Date.now()}-${Math.random()}`
    );

    const secretEvents = await runtime.streamCodexWithAppServer({
      providerId: "codex",
      taskId: "task-secret-mcp-env",
      prompt: "Use the authenticated MCP server",
      cwd: process.cwd(),
      runtimeOptions: {
        codexBinaryPath: "/tmp/fake-codex-secret-mcp-env",
        boundSecretIds: ["00000000-0000-4000-8000-000000000001"],
      },
    });

    expect(resolvedSecretRequestCount).toBe(1);
    expect(fakeChildren).toHaveLength(2);
    expect(fakeChildren[0]?.spawnEnv[envName]).toBe(process.env[envName]);
    expect(fakeChildren[0]?.killed).toBe(false);
    expect(fakeChildren[1]?.spawnEnv[envName]).toBe(secretValue);
    expect(fakeChildren[1]?.killed).toBe(true);
    expect(JSON.stringify(secretEvents)).not.toContain(secretValue);

    nextBoundSecretEnv = {};
    await runtime.streamCodexWithAppServer({
      providerId: "codex",
      taskId: "task-without-secret",
      prompt: "Continue without the secret",
      cwd: process.cwd(),
      runtimeOptions: {
        codexBinaryPath: "/tmp/fake-codex-secret-mcp-env",
      },
    });

    expect(fakeChildren).toHaveLength(2);
    expect(fakeChildren[0]?.spawnEnv[envName]).toBe(process.env[envName]);
    expect(fakeChildren[0]?.killed).toBe(false);
  });

  test("restarts App Server when project MCP config appears between turns", async () => {
    const cwd = await mkdtemp(
      path.join(tmpdir(), "stave-codex-project-refresh-"),
    );
    tempDirectories.push(cwd);
    const binaryPath = "/tmp/fake-codex-project-refresh";
    const runtime = await import(
      `../electron/providers/codex-app-server-runtime?project-refresh-test=${Date.now()}-${Math.random()}`
    );
    const stream = () =>
      runtime.streamCodexWithAppServer({
        providerId: "codex",
        taskId: "task-project-refresh",
        prompt: "Inspect the runtime",
        cwd,
        runtimeOptions: {
          codexBinaryPath: binaryPath,
        },
      });

    await stream();
    expect(fakeChildren).toHaveLength(1);

    const dotCodexFolder = path.join(cwd, ".codex");
    await mkdir(dotCodexFolder, { recursive: true });
    await writeFile(
      path.join(dotCodexFolder, "config.toml"),
      "[mcp_servers.crane]\nurl = 'http://one'\n",
    );
    await stream();

    expect(fakeChildren).toHaveLength(2);
    expect(fakeChildren[0]?.killed).toBe(true);
    expect(
      fakeChildren[1]?.receivedMessages.some(
        (message) => message.method === "thread/start",
      ),
    ).toBe(true);
    expect(
      fakeChildren[1]?.receivedMessages.some(
        (message) => message.method === "thread/resume",
      ),
    ).toBe(false);
  });

  test("restarts a prestarted App Server when MCP config changes before the first turn", async () => {
    const cwd = await mkdtemp(
      path.join(tmpdir(), "stave-codex-prestarted-mcp-refresh-"),
    );
    tempDirectories.push(cwd);
    const binaryPath = "/tmp/fake-codex-prestarted-mcp-refresh";
    const runtime = await import(
      `../electron/providers/codex-app-server-runtime?prestarted-mcp-refresh-test=${Date.now()}-${Math.random()}`
    );

    await runtime.getCodexMcpRuntimeStatus({
      runtimeOptions: { codexBinaryPath: binaryPath },
    });
    expect(fakeChildren).toHaveLength(1);

    await new Promise((resolve) => setTimeout(resolve, 5));
    const dotCodexFolder = path.join(cwd, ".codex");
    await mkdir(dotCodexFolder, { recursive: true });
    await writeFile(
      path.join(dotCodexFolder, "config.toml"),
      "[mcp_servers.crane]\nurl = 'http://one'\n",
    );

    await runtime.streamCodexWithAppServer({
      providerId: "codex",
      taskId: "task-prestarted-mcp-refresh",
      prompt: "Inspect the runtime",
      cwd,
      runtimeOptions: { codexBinaryPath: binaryPath },
    });

    expect(fakeChildren).toHaveLength(2);
    expect(fakeChildren[0]?.killed).toBe(true);
    expect(
      fakeChildren[1]?.receivedMessages.some(
        (message) => message.method === "thread/start",
      ),
    ).toBe(true);
  });
});

describe("Codex worker activity identity mapping", () => {
  const createMapper = () =>
    createCodexWorkerActivityMapper({
      workerExecution: null,
      inputMaxBytes: 4_096,
      outputMaxBytes: 4_096,
    });

  const startedActivity = {
    id: "activity-1",
    type: "subAgentActivity",
    kind: "started",
    agentThreadId: "thread-worker-1",
    agentPath: "/root/terra_ack",
  };

  test("tags the spawn tool event with the child agentThreadId", () => {
    const mapper = createMapper();

    const started = mapper.mapStarted(startedActivity);

    expect(started.handled).toBe(true);
    expect(started.events).toEqual([
      {
        type: "tool",
        toolUseId: "activity-1",
        toolName: "collaboration:spawn_agent",
        input: '{"task_name":"terra_ack","agentThreadId":"thread-worker-1"}',
        state: "input-available",
        agentId: "thread-worker-1",
      },
    ]);
    expect(mapper.ownsChildThread("thread-worker-1")).toBe(true);
    expect(mapper.agentIdForToolUseId("activity-1")).toBe("thread-worker-1");
  });

  test("carries both the parent tool id and the child agent id on progress", () => {
    const mapper = createMapper();
    mapper.mapStarted(startedActivity);

    const progress = mapper.mapForeignNotification({
      method: "item/completed",
      threadId: "thread-worker-1",
      params: {
        item: {
          id: "worker-progress-1",
          type: "agentMessage",
          phase: "commentary",
          text: "Checking the requested result",
        },
      },
    });

    expect(progress.events).toEqual([
      {
        type: "subagent_progress",
        toolUseId: "activity-1",
        content: "Checking the requested result",
        agentId: "thread-worker-1",
      },
    ]);
    // The link must survive a non-final message.
    expect(mapper.ownsChildThread("thread-worker-1")).toBe(true);
    expect(mapper.agentIdForToolUseId("activity-1")).toBe("thread-worker-1");
  });

  test("forwards namespaced child tools without turning worker text into the parent answer", () => {
    const mapper = createMapper();
    mapper.mapStarted(startedActivity);

    const started = mapper.mapForeignNotification({
      method: "item/started",
      threadId: "thread-worker-1",
      params: {
        item: {
          id: "command-1",
          type: "commandExecution",
          command: "bun test",
        },
      },
    });
    const delta = mapper.mapForeignNotification({
      method: "item/commandExecution/outputDelta",
      threadId: "thread-worker-1",
      params: { itemId: "command-1", delta: "17 pass" },
    });
    const completed = mapper.mapForeignNotification({
      method: "item/completed",
      threadId: "thread-worker-1",
      params: {
        item: {
          id: "command-1",
          type: "commandExecution",
          command: "bun test",
          aggregatedOutput: "17 pass\n0 fail",
          status: "completed",
        },
      },
    });

    const childToolId = "child:15:thread-worker-1:command-1";
    expect(started.events).toEqual([{
      type: "tool",
      toolUseId: childToolId,
      toolName: "bash",
      input: "bun test",
      state: "input-available",
      ownerAgentId: "thread-worker-1",
      parentToolUseId: "activity-1",
    }]);
    expect(delta.events).toEqual([{
      type: "tool_result",
      tool_use_id: childToolId,
      output: "17 pass",
      isPartial: true,
    }]);
    expect(completed.events).toEqual([{
      type: "tool_result",
      tool_use_id: childToolId,
      output: "17 pass\n0 fail",
    }]);
    expect([...started.events, ...delta.events, ...completed.events].some(
      event => event.type === "text",
    )).toBe(false);
  });

  test("opens a child tool when only its completion notification arrives", () => {
    const mapper = createMapper();
    mapper.mapStarted(startedActivity);

    const completed = mapper.mapForeignNotification({
      method: "item/completed",
      threadId: "thread-worker-1",
      params: {
        item: {
          id: "mcp-1",
          type: "mcpToolCall",
          server: "repo",
          tool: "search",
          arguments: { query: "ActivityDetailDialog" },
          result: { matches: 1 },
          status: "completed",
        },
      },
    });

    const childToolId = "child:15:thread-worker-1:mcp-1";
    expect(completed.events).toEqual([
      {
        type: "tool",
        toolUseId: childToolId,
        toolName: "repo:search",
        input: '{"query":"ActivityDetailDialog"}',
        state: "input-available",
        ownerAgentId: "thread-worker-1",
        parentToolUseId: "activity-1",
      },
      {
        type: "tool_result",
        tool_use_id: childToolId,
        output: '{"matches":1}',
      },
    ]);
  });

  test("drops orphan child deltas and namespaces the same item id per child", () => {
    const mapper = createMapper();
    mapper.mapStarted(startedActivity);
    mapper.mapStarted({
      id: "activity-2",
      type: "subAgentActivity",
      kind: "started",
      agentThreadId: "thread-worker-2",
      agentPath: "/root/second",
    });

    expect(mapper.mapForeignNotification({
      method: "item/commandExecution/outputDelta",
      threadId: "thread-worker-1",
      params: { itemId: "shared", delta: "orphan" },
    }).events).toEqual([]);
    const first = mapper.mapForeignNotification({
      method: "item/started",
      threadId: "thread-worker-1",
      params: { item: { id: "shared", type: "commandExecution", command: "one" } },
    });
    const second = mapper.mapForeignNotification({
      method: "item/started",
      threadId: "thread-worker-2",
      params: { item: { id: "shared", type: "commandExecution", command: "two" } },
    });

    expect(first.events[0]).toMatchObject({
      type: "tool",
      toolUseId: "child:15:thread-worker-1:shared",
      ownerAgentId: "thread-worker-1",
    });
    expect(second.events[0]).toMatchObject({
      type: "tool",
      toolUseId: "child:15:thread-worker-2:shared",
      ownerAgentId: "thread-worker-2",
    });
  });

  test("marks a child MCP error as failed when status is absent", () => {
    const mapper = createMapper();
    mapper.mapStarted(startedActivity);

    const completed = mapper.mapForeignNotification({
      method: "item/completed",
      threadId: "thread-worker-1",
      params: {
        item: {
          id: "mcp-error",
          type: "mcpToolCall",
          server: "repo",
          tool: "search",
          error: { message: "Search failed" },
        },
      },
    });

    expect(completed.events.at(-1)).toEqual({
      type: "tool_result",
      tool_use_id: "child:15:thread-worker-1:mcp-error",
      output: "[error] Search failed",
      isError: true,
    });
  });

  test("clears both directions of the child thread link on the final answer", () => {
    const mapper = createMapper();
    mapper.mapStarted(startedActivity);

    const final = mapper.mapForeignNotification({
      method: "item/completed",
      threadId: "thread-worker-1",
      params: {
        item: {
          id: "worker-message-1",
          type: "agentMessage",
          phase: "final_answer",
          text: "WORKER_TERRA_OK",
        },
      },
    });

    expect(final.events).toEqual([
      {
        type: "tool_result",
        tool_use_id: "activity-1",
        output: "WORKER_TERRA_OK",
      },
    ]);
    expect(mapper.ownsChildThread("thread-worker-1")).toBe(false);
    expect(mapper.agentIdForToolUseId("activity-1")).toBeUndefined();
    // A later notification for the finished child is no longer owned.
    expect(
      mapper.mapForeignNotification({
        method: "turn/completed",
        threadId: "thread-worker-1",
        params: { turn: { id: "turn-worker-1", status: "failed" } },
      }),
    ).toEqual({ handled: false, events: [] });
  });

  test("clears both directions of the child thread link on a failed turn", () => {
    const mapper = createMapper();
    mapper.mapStarted(startedActivity);

    const failed = mapper.mapForeignNotification({
      method: "turn/completed",
      threadId: "thread-worker-1",
      params: { turn: { id: "turn-worker-1", status: "failed" } },
    });

    expect(failed.events).toEqual([
      {
        type: "tool_result",
        tool_use_id: "activity-1",
        output: "[error] Worker turn failed.",
        isError: true,
      },
    ]);
    expect(mapper.ownsChildThread("thread-worker-1")).toBe(false);
    expect(mapper.agentIdForToolUseId("activity-1")).toBeUndefined();
  });

  test("a collab item that only targets a thread claims no spawn identity", () => {
    // `agentId` points down at a worker the call spawned and `parentToolUseId`
    // means "the call this one ran inside". A send_message to an existing
    // worker did neither: tagging it with the receiver's identity drew a
    // main-loop call as work happening inside the agent it messaged.
    const mapper = createMapper();
    mapper.mapStarted(startedActivity);

    const collab = mapper.mapStarted({
      id: "collab-item-2",
      type: "collabToolCall",
      tool: "send_message",
      receiverThreadId: "thread-worker-1",
      prompt: "Report back",
    });

    expect(collab.events[0]).toMatchObject({
      type: "tool",
      toolUseId: "collab-item-2",
      toolName: "collaboration:send_message",
    });
    expect(collab.events[0]).not.toHaveProperty("agentId");
    expect(collab.events[0]).not.toHaveProperty("parentToolUseId");
  });

  test("a collab item that spawned a thread names it without claiming a parent", () => {
    const mapper = createMapper();

    const collab = mapper.mapStarted({
      id: "collab-item-4",
      type: "collabToolCall",
      tool: "spawn_agent",
      newThreadId: "thread-worker-2",
      prompt: "Audit the reducer",
    });

    expect(collab.events[0]).toMatchObject({
      type: "tool",
      toolUseId: "collab-item-4",
      toolName: "collaboration:spawn_agent",
      agentId: "thread-worker-2",
    });
    expect(collab.events[0]).not.toHaveProperty("parentToolUseId");
  });

  test("a spawn with several receivers cannot attribute progress to the first, yet answers their requests", () => {
    const mapper = createMapper();
    mapper.mapStarted({
      id: "spawn", type: "collabToolCall", tool: "spawn_agent",
      receiverThreadIds: ["thread-a", "thread-b"],
    });
    expect(mapper.agentIdForToolUseId("spawn")).toBeUndefined();
    expect(mapper.mapForeignNotification({
      method: "item/completed", threadId: "thread-a",
      params: { item: { type: "agentMessage", phase: "commentary", text: "Working" } },
    }).handled).toBe(false);
    // Both children belong to this turn: a request they raise must not be dropped unanswered.
    expect(mapper.ownsChildThread("thread-a")).toBe(true);
    expect(mapper.ownsChildThread("thread-b")).toBe(true);
    expect(mapper.ownsChildThread("thread-other")).toBe(false);
  });

  test("omits identity fields when a collab item names no child thread", () => {
    const mapper = createMapper();

    const collab = mapper.mapStarted({
      id: "collab-item-3",
      type: "collabToolCall",
      tool: "list_agents",
    });

    expect(collab.events[0]).not.toHaveProperty("agentId");
    expect(collab.events[0]).not.toHaveProperty("parentToolUseId");
  });
});


test("surfaces thread resolution and rerouting only for the active Codex turn", async () => {
  const events = await streamScenario("model-reroute", { model: "gpt-6-sol" }, ["model_resolved", "system"]);
  expect(events.filter(event => event.type === "model_resolved")).toMatchObject([
    { type: "model_resolved", resolvedProviderId: "codex", resolvedModel: "gpt-5.6-sol" },
    { type: "model_resolved", resolvedProviderId: "codex", resolvedModel: "gpt-6-astra" },
  ]);
  expect(JSON.stringify(events)).not.toContain("wrong-thread-model");
  expect(JSON.stringify(events)).not.toContain("wrong-turn-model");
  expect(JSON.stringify(events)).toContain("high-risk cyber activity policy");
});
