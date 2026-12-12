import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ProviderAccountRegistry } from "../electron/provider-accounts/registry";
import { withProviderAccountScope } from "../electron/provider-accounts/runtime-scope";
import { withGatewayCredential } from "../electron/provider-accounts/gateway-runtime";
import { ensureCodexThread } from "../electron/providers/codex-ensure-thread";
import {
  noteCodexModelRefused,
  resolveCodexModelRetryFallback,
  resolveUnadvertisedCodexModelFallback,
} from "../electron/providers/codex-model-availability";
import { runCodexReadOnlyPromptWithClient } from "../electron/providers/codex-read-only-prompt";

function catalog(models: string[]) {
  return { data: models.map((id) => ({ id, model: id })), nextCursor: null };
}

describe("unadvertised Codex model fallback", () => {
  test("starts a model the runtime does not list on its listed same-rung predecessor", async () => {
    const methods: string[] = [];
    const request = async <T>(method: string): Promise<T> => {
      methods.push(method);
      return catalog(["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6-luna"]) as T;
    };
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request })).toBe("gpt-6.2-astra");
    // A listed model, or one without a predecessor, keeps the request and reads nothing.
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.2-sol", request })).toBeUndefined();
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6-luna", request: async <T>(): Promise<T> => { throw new Error("unexpected read"); } })).toBeUndefined();
    // The catalog is read once per owner within its freshness window.
    expect(methods).toEqual(["model/list"]);
  });

  test("keeps the requested model when the catalog is unknown or lacks the predecessor too", async () => {
    const owner = {};
    const failing = async <T>(): Promise<T> => { throw new Error("method not found"); };
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request: failing, owner })).toBeUndefined();
    const empty = async <T>(): Promise<T> => ({ data: [] }) as T;
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request: empty, owner: {} })).toBeUndefined();
    const neither = async <T>(): Promise<T> => catalog(["gpt-6-luna"]) as T;
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request: neither, owner: {} })).toBeUndefined();
    // More pages than it reads: unknown, never a guess.
    const endless = async <T>(): Promise<T> => ({ data: [{ id: "gpt-6.2-astra" }], nextCursor: "more" }) as T;
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request: endless, owner: {} })).toBeUndefined();
  });

  test("reads every catalog page and rereads after the freshness window", async () => {
    let reads = 0;
    const pages = [
      { data: [{ id: "gpt-6.2-sol" }], nextCursor: "page-2" },
      { data: [{ id: "gpt-6.2-astra" }], nextCursor: null },
    ];
    const request = async <T>(_method: string, params: unknown): Promise<T> => {
      reads += 1;
      const cursor = (params as { cursor?: string }).cursor;
      return (cursor ? pages[1] : pages[0]) as T;
    };
    const owner = {};
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request, owner, now: 0 })).toBe("gpt-6.2-astra");
    expect(reads).toBe(2);
    await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request, owner, now: 59_000 });
    expect(reads).toBe(2);
    await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request, owner, now: 61_000 });
    expect(reads).toBe(4);
  });
});

describe("API connection and remembered refusals", () => {
  const unexpectedRead = async <T>(): Promise<T> => { throw new Error("unexpected model/list read"); };

  test("a connection decides by the models it pins, not the App Server catalog", async () => {
    // Pins GPT-6.3 Astra: it starts as requested even though the sign-in catalog lacks it.
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request: unexpectedRead, connectionModels: ["openai/gpt-6.3-astra"] })).toBeUndefined();
    // Pins only the predecessor: start there instead of failing the pinned-model check.
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request: unexpectedRead, connectionModels: ["openai/gpt-6.2-astra"] })).toBe("gpt-6.2-astra");
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request: unexpectedRead, connectionModels: ["openai/gpt-oss-120b"] })).toBeUndefined();
    // A refused turn retries only on a predecessor the connection can serve.
    expect(resolveCodexModelRetryFallback({ model: "gpt-6.3-astra", connectionModels: ["openai/gpt-6.3-astra"] })).toBeUndefined();
    expect(resolveCodexModelRetryFallback({ model: "gpt-6.3-astra", connectionModels: ["openai/gpt-6.3-astra", "openai/gpt-6.2-astra"] })).toBe("gpt-6.2-astra");
    expect(resolveCodexModelRetryFallback({ model: "gpt-6.3-astra" })).toBe("gpt-6.2-astra");
  });

  test("a refused model starts on its predecessor until the refusal expires", async () => {
    const owner = {};
    const request = async <T>(): Promise<T> => catalog(["gpt-6.3-astra", "gpt-6.2-astra"]) as T;
    noteCodexModelRefused({ owner, model: "gpt-6.3-astra", now: 0 });
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request, owner, now: 60_000 })).toBe("gpt-6.2-astra");
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request, owner: {}, now: 60_000 })).toBeUndefined();
    expect(await resolveUnadvertisedCodexModelFallback({ model: "gpt-6.3-astra", request, owner, now: 11 * 60_000 })).toBeUndefined();
  });
});

describe("chat thread start on an API connection", () => {
  let root: string;
  const originalRoot = process.env.STAVE_USER_DATA_PATH;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "stave-codex-availability-")));
    process.env.STAVE_USER_DATA_PATH = root;
  });
  afterEach(() => {
    if (originalRoot === undefined) delete process.env.STAVE_USER_DATA_PATH;
    else process.env.STAVE_USER_DATA_PATH = originalRoot;
    rmSync(root, { recursive: true, force: true });
  });

  test("a connection that pins GPT-6.3 Astra starts it even when the sign-in catalog lists only GPT-6.2 Astra", async () => {
    const connection = new ProviderAccountRegistry(root).createApiConnection({
      label: "Company gateway",
      kind: "vercel-ai-gateway",
      secretId: "11111111-1111-4111-8111-111111111111",
      models: [{ id: "openai/gpt-6.3-astra", name: "GPT-6.3 Astra" }],
    });
    const starts: Array<string | undefined> = [];
    const client = {
      async request<T>(method: string, params: unknown): Promise<T> {
        if (method === "model/list") return catalog(["gpt-6.2-astra"]) as T;
        starts.push((params as { model?: string }).model);
        return { thread: { id: "thread-connection" }, model: (params as { model?: string }).model } as T;
      },
      threadLifetime: { async acquire() { return () => {}; } },
    };
    const started = await withGatewayCredential({ codex: { profileId: connection.id, token: "test-token" } }, () =>
      withProviderAccountScope({ codexAccountProfileId: connection.id }, () =>
        ensureCodexThread({
          client,
          executablePath: "/tmp/fake-codex-connection",
          taskId: "astra-63-connection",
          cwd: process.cwd(),
          input: "hello",
          runtimeOptions: { model: "gpt-6.3-astra" },
        })));
    expect(starts).toEqual(["openai/gpt-6.3-astra"]);
    expect(started.fallbackModel).toBeUndefined();
  });
});

describe("chat thread start", () => {
  function client(models: string[] | null) {
    const starts: Array<{ method: string; model?: string }> = [];
    return {
      starts,
      client: {
        async request<T>(method: string, params: unknown): Promise<T> {
          if (method === "model/list") {
            if (!models) throw new Error("method not found");
            return catalog(models) as T;
          }
          const model = (params as { model?: string }).model;
          starts.push({ method, model });
          return { thread: { id: `thread-${starts.length}` }, model } as T;
        },
        threadLifetime: { async acquire() { return () => {}; } },
      },
    };
  }

  test("an unlisted GPT-6.3 Astra starts on GPT-6.2 Astra and reports the substitution", async () => {
    const runtime = client(["gpt-6.2-sol", "gpt-6.2-astra"]);
    const started = await ensureCodexThread({
      client: runtime.client,
      executablePath: "/tmp/fake-codex-availability",
      taskId: "astra-63-unlisted",
      cwd: process.cwd(),
      input: "hello",
      runtimeOptions: { model: "gpt-6.3-astra" },
    });
    expect(runtime.starts).toEqual([{ method: "thread/start", model: "gpt-6.2-astra" }]);
    expect(started.fallbackModel).toBe("gpt-6.2-astra");
    expect(started.resolvedModel).toBe("gpt-6.2-astra");
  });

  test("a listed GPT-6.3 Astra, or an unreadable catalog, starts as requested", async () => {
    for (const models of [["gpt-6.3-astra", "gpt-6.2-astra"], null]) {
      const runtime = client(models);
      const started = await ensureCodexThread({
        client: runtime.client,
        executablePath: "/tmp/fake-codex-availability",
        taskId: `astra-63-listed-${models ? "catalog" : "unknown"}`,
        cwd: process.cwd(),
        input: "hello",
        runtimeOptions: { model: "gpt-6.3-astra" },
      });
      expect(runtime.starts).toEqual([{ method: "thread/start", model: "gpt-6.3-astra" }]);
      expect(started.fallbackModel).toBeUndefined();
    }
  });
});

describe("read-only prompt (Side Question)", () => {
  function readOnlyRuntime(args: { models: string[]; refuse: string[] }) {
    const threadModels: string[] = [];
    const deleted: string[] = [];
    let threads = 0;
    const request = async <T>(method: string, params: unknown): Promise<T> => {
      const model = (params as { runtimeOptions?: { model?: string } } | undefined)?.runtimeOptions?.model;
      if (method === "model/list") return catalog(args.models) as T;
      if (method === "account/read") return { account: { type: "chatgpt" }, requiresOpenaiAuth: true } as T;
      if (method === "thread/start" || method === "thread/resume") {
        threads += 1;
        threadModels.push(model ?? "");
        const resumed = (params as { threadId?: string }).threadId;
        return { thread: { id: resumed ?? `thread-${threads}` } } as T;
      }
      if (method === "turn/start") {
        if (model && args.refuse.includes(model)) {
          return { turn: { id: `turn-${threads}`, status: "failed", error: { message: `The model ${model} is not available with this account.` } } } as T;
        }
        return { turn: { id: `turn-${threads}`, status: "completed", items: [{ type: "agentMessage", text: "answer" }] } } as T;
      }
      if (method === "thread/delete") deleted.push((params as { threadId: string }).threadId);
      return {} as T;
    };
    const run = (options: { resumeSessionId?: string } = {}) =>
      runCodexReadOnlyPromptWithClient({
        runtimeCwd: "/workspace/stave",
        prompt: "What changed?",
        model: "gpt-6.3-astra",
        request,
        readTurnUsage: () => null,
        subscribe: () => () => {},
        buildThreadStartParams: (params) => params,
        buildThreadResumeParams: (params) => params,
        buildTurnStartParams: (params) => params,
        ...options,
      });
    return { run, threadModels, deleted };
  }

  test("an unlisted GPT-6.3 Astra answers on GPT-6.2 Astra", async () => {
    const runtime = readOnlyRuntime({ models: ["gpt-6.2-astra"], refuse: ["gpt-6.3-astra"] });
    const result = await runtime.run();
    expect(result).toMatchObject({ ok: true, text: "answer", model: "gpt-6.2-astra" });
    expect(runtime.threadModels).toEqual(["gpt-6.2-astra"]);
  });

  test("a listed GPT-6.3 Astra the account cannot use is retried once on GPT-6.2 Astra", async () => {
    const runtime = readOnlyRuntime({ models: ["gpt-6.3-astra", "gpt-6.2-astra"], refuse: ["gpt-6.3-astra"] });
    const result = await runtime.run();
    expect(result).toMatchObject({ ok: true, text: "answer", model: "gpt-6.2-astra" });
    expect(runtime.threadModels).toEqual(["gpt-6.3-astra", "gpt-6.2-astra"]);
    // The refused thread is deleted, as every ephemeral read-only thread is.
    expect(runtime.deleted).toEqual(["thread-1", "thread-2"]);
  });

  test("does not retry a second time or a resumed session", async () => {
    const both = readOnlyRuntime({ models: ["gpt-6.3-astra", "gpt-6.2-astra"], refuse: ["gpt-6.3-astra", "gpt-6.2-astra"] });
    expect(await both.run()).toMatchObject({ ok: false, detail: expect.stringContaining("gpt-6.2-astra is not available") });
    expect(both.threadModels).toEqual(["gpt-6.3-astra", "gpt-6.2-astra"]);

    // A resumed session already holds the prompt, so it is not run twice.
    const resumed = readOnlyRuntime({ models: ["gpt-6.3-astra", "gpt-6.2-astra"], refuse: ["gpt-6.3-astra"] });
    expect(await resumed.run({ resumeSessionId: "kept-session" })).toMatchObject({ ok: false, detail: expect.stringContaining("gpt-6.3-astra is not available") });
    expect(resumed.threadModels).toEqual(["gpt-6.3-astra"]);
  });
});
