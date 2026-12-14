import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { buildStarterProfile } from "../src/lib/providers/auto-routing-profile";
import { AGENT_RUN_LIMITS } from "../src/lib/agent-runs/domain";
import type { AgentRunCommandResponse, AgentRunStartArgs } from "../src/lib/agent-runs/api";
import { useAgentAssignmentsStore, type TaskAgent } from "../src/store/agent-assignments-store";
import { registerAgentRunBridge } from "../src/store/agent-run-send";
import { defaultSettings } from "../src/store/app-settings";
import { cancelPendingAutoRouting } from "../src/store/auto-routing-dispatch";
import { usePendingAutoRoutingStore } from "../src/store/pending-auto-routing-store";
import { flushPendingSnapshotPersists } from "../src/store/workspace-session-state";

// #646: the composer is cleared on send, then the agent-run start is awaited.
// A refused run blocks the send without starting a plain turn or classifier.
// Recovery may not overwrite text typed while the start was pending.

const originalWindow = (globalThis as { window?: unknown }).window;
const TASK_ID = "task-agent-refused";
const PROMPT = "Add CSV export to the report page.";
const TYPED = "Also check the PDF export.";

let startedTurns = 0;
let classifiersStarted = 0;
let refuseStart: (() => void) | null = null;

function installWindow() {
  startedTurns = 0;
  refuseStart = null;
  classifiersStarted = 0;
  const storage = new Map<string, string>();
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
      clear: () => storage.clear(),
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    api: {
      provider: {
        classifyRoute: () => {
          classifiersStarted += 1;
          return new Promise(() => {});
        },
        cancelRouteClassification: async () => ({ ok: true }),
        startPushTurn: async () => {
          startedTurns += 1;
          return { ok: true, streamId: "stream-1", turnId: "turn-1" };
        },
        subscribeStreamEvents: () => () => {},
        abortTurn: async () => ({ ok: true, message: "aborted" }),
        cleanupTask: async () => ({ ok: true, message: "cleaned" }),
      },
    },
  };
  useAgentAssignmentsStore.setState({
    byTaskId: { [TASK_ID]: { agentConfigId: "implementer", agentName: "Implementer" } as TaskAgent },
  });
}

async function seedStore() {
  const { useAppStore } = await import("../src/store/app.store");
  // After the store's import, which registers the agent runs store's own bridge.
  registerAgentRunBridge({
    activeAgentRun: () => null,
    start: () =>
      new Promise<AgentRunCommandResponse>((resolve) => {
        refuseStart = () => resolve({ ok: false, agentRun: null });
      }),
    cancel: async () => ({ ok: true, agentRun: null }),
    watchFirstPrompt: () => {},
  });
  const profile = buildStarterProfile("starter-balanced");
  useAppStore.setState({
    ...useAppStore.getInitialState(),
    hasHydratedWorkspaces: true,
    workspaces: [{ id: "ws-agent", name: "Agent", updatedAt: "2026-10-01T00:00:00.000Z" }],
    activeWorkspaceId: "ws-agent",
    repositoryPath: "/tmp/stave-project",
    workspacePathById: { "ws-agent": "/tmp/stave-project/.stave/workspaces/agent" },
    workspaceBranchById: { "ws-agent": "agent" },
    workspaceDefaultById: { "ws-agent": false },
    taskWorkspaceIdById: { [TASK_ID]: "ws-agent" },
    tasks: [
      {
        id: TASK_ID,
        title: "Agent task",
        provider: "codex",
        updatedAt: "2026-10-01T00:00:00.000Z",
        unread: false,
        archivedAt: null,
      },
    ],
    activeTaskId: TASK_ID,
    draftProvider: "codex",
    messagesByTask: { [TASK_ID]: [] },
    activeTurnIdsByTask: {},
    nativeSessionReadyByTask: {},
    providerSessionByTask: {},
    promptDraftByTask: {
      [TASK_ID]: { text: PROMPT, attachedFilePaths: [], attachments: [], runtimeOverrides: { autoRouting: true } },
    },
    failedSendsByTask: {},
    settings: {
      ...defaultSettings,
      autoRoutingEnabled: true,
      autoRoutingProfile: { ...profile, signals: { ...profile.signals, classifier: true } },
    },
  });
  return useAppStore;
}

/** Sends, types while the start is pending (unless `typed` is empty), then refuses the start. */
async function sendTypeAndRefuse(typed: string) {
  const useAppStore = await seedStore();
  const send = useAppStore.getState().sendUserMessage({ taskId: TASK_ID, content: PROMPT, turnOrigin: "conversation" });
  expect(useAppStore.getState().promptDraftByTask[TASK_ID]?.text).toBe("");
  if (typed) useAppStore.getState().updatePromptDraft({ taskId: TASK_ID, patch: { text: typed } });
  while (!refuseStart) await Bun.sleep(1);
  refuseStart();
  await send;
  return { useAppStore, send };
}

beforeEach(() => {
  installWindow();
  usePendingAutoRoutingStore.setState({ byTaskId: {} });
});

afterEach(async () => {
  await flushPendingSnapshotPersists();
  cancelPendingAutoRouting(TASK_ID);
  // Put back the agent runs store's own bridge, which the app store's import registered.
  registerAgentRunBridge((await import("../src/store/agent-runs-store")).agentRunsStoreBridge);
  useAgentAssignmentsStore.setState({ byTaskId: {} });
  usePendingAutoRoutingStore.setState({ byTaskId: {} });
  (globalThis as { window?: unknown }).window = originalWindow;
});

describe("a refused agent-run start", () => {
  test("blocks a refused start, preserves newer text and never dispatches a single turn", async () => {
    const { useAppStore, send } = await sendTypeAndRefuse(TYPED);
    expect(await send).toMatchObject({ status: "blocked" });
    expect(startedTurns).toBe(0);
    expect(classifiersStarted).toBe(0);
    expect(useAppStore.getState().promptDraftByTask[TASK_ID]?.text).toBe(TYPED);
    expect(useAppStore.getState().failedSendsByTask[TASK_ID]).toEqual([expect.objectContaining({ text: PROMPT })]);
    expect(useAppStore.getState().messagesByTask[TASK_ID]).toEqual([]);
    expect(usePendingAutoRoutingStore.getState().byTaskId[TASK_ID]).toBeUndefined();
  });

  test("gives the prompt back to a composer still empty since the send", async () => {
    const { useAppStore, send } = await sendTypeAndRefuse("");
    expect(await send).toMatchObject({ status: "blocked" });
    expect(startedTurns).toBe(0);
    expect(useAppStore.getState().promptDraftByTask[TASK_ID]?.text).toBe(PROMPT);
    expect(useAppStore.getState().failedSendsByTask[TASK_ID]).toBeUndefined();
  });
});

describe("the accounts an agent-run start carries", () => {
  test("a composer send starts the run on the accounts selected now, not System default", async () => {
    const personal = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
    const useAppStore = await seedStore();
    const inputs: AgentRunStartArgs[] = [];
    registerAgentRunBridge({
      activeAgentRun: () => null,
      start: async (input) => {
        inputs.push(input);
        return { ok: false, agentRun: null };
      },
      cancel: async () => ({ ok: true, agentRun: null }),
      watchFirstPrompt: () => {},
    });
    useAppStore.setState({ settings: { ...useAppStore.getState().settings, claudeAccountProfileId: personal } });
    await useAppStore.getState().sendUserMessage({ taskId: TASK_ID, content: PROMPT, turnOrigin: "conversation" });
    expect(inputs).toHaveLength(1);
    expect(inputs[0]?.accounts).toEqual({ claudeAccountProfileId: personal, codexAccountProfileId: "system-default" });
  });
});

for (const provider of ["codex", "claude-code"] as const) {
  test(`a ${provider} agent-run send names an untitled task from the user assignment`, async () => {
    const useAppStore = await seedStore();
    const prompts: string[] = [];
    (window.api.provider as unknown as Record<string, unknown>).suggestTaskName = async (input: { prompt: string }) => {
      prompts.push(input.prompt);
      return { ok: true, title: "Add report CSV export", utility: { degraded: false } };
    };
    registerAgentRunBridge({
      activeAgentRun: () => null,
      start: async () => ({ ok: true, agentRun: { agentRun: { id: "run-title" } } as never }),
      cancel: async () => ({ ok: true, agentRun: null }), watchFirstPrompt: () => {},
    });
    useAppStore.setState((state) => ({ tasks: state.tasks.map((task) => ({ ...task, title: "New task", provider })) }));
    expect((await useAppStore.getState().sendUserMessage({ taskId: TASK_ID, content: PROMPT, turnOrigin: "conversation" })).status).toBe("run-started");
    await Promise.resolve();
    expect(prompts).toEqual([PROMPT]);
    expect(useAppStore.getState().tasks[0]?.title).toBe("Add report CSV export");
  });

  test(`a ${provider} composer keeps inline images and staged task context on the run`, async () => {
    const useAppStore = await seedStore();
    const inputs: AgentRunStartArgs[] = [];
    registerAgentRunBridge({
      activeAgentRun: () => null,
      start: async (input) => {
        inputs.push(input);
        return { ok: true, agentRun: { agentRun: { id: "run-context" } } as never };
      },
      cancel: async () => ({ ok: true, agentRun: null }),
      watchFirstPrompt: () => {},
    });
    const image = { kind: "image" as const, id: "img", label: "Screen", mimeType: "image/png", dataUrl: "data:image/png;base64,aA==" };
    useAppStore.setState((state) => ({
      tasks: [...state.tasks.map((task) => ({ ...task, provider })), { ...state.tasks[0]!, id: "research", title: "Research" }],
      messagesByTask: { ...state.messagesByTask, research: [{ id: "answer", role: "assistant", content: "Fix the redirect guard.", timestamp: "2026-10-12T00:00:00Z" }] },
      promptDraftByTask: { [TASK_ID]: { text: PROMPT, attachedFilePaths: [], attachments: [image], promptBatch: [{
        id: "batch", createdAt: "2026-10-12T00:00:00Z", content: "Use the attached review", attachments: [{
          kind: "task-context", id: "task-ref", taskId: "research", workspaceId: "ws-agent", title: "Research", scope: "latest-reply",
        }],
      }] } },
    }));
    const result = await useAppStore.getState().sendUserMessage({ taskId: TASK_ID, content: PROMPT, turnOrigin: "conversation" });
    expect(result.status).toBe("run-started");
    expect(inputs).toHaveLength(1);
    expect(inputs[0]?.initialContext?.imageContexts).toEqual([{ dataUrl: image.dataUrl, label: image.label, mimeType: image.mimeType }]);
    expect(inputs[0]?.initialContext?.retrievedContextParts?.map((part) => part.content).join("\n")).toContain("Fix the redirect guard.");
    expect(inputs[0]?.assignment).toContain("Use the attached review");
    expect(startedTurns).toBe(0);
  });
}

for (const provider of ["codex", "claude-code"] as const) {
  test(`${provider} unloaded existing run continues through the native send consumer`, async () => {
    const store = await seedStore();
    store.setState((state) => ({ settings: { ...state.settings, autoRoutingEnabled: false },
      tasks: state.tasks.map((task) => ({ ...task, provider })),
      promptDraftByTask: { [TASK_ID]: { text: PROMPT, attachedFilePaths: [], attachments: [] } } }));
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    let loaded = false;
    let starts = 0;
    registerAgentRunBridge({
      activeAgentRun: () => loaded ? { id: "existing", agentOrigin: true, providerId: provider } : undefined,
      resolveActiveAgentRun: async () => {
        await ready;
        loaded = true;
        return { id: "existing", agentOrigin: true, providerId: provider };
      },
      start: async () => { starts++; return { ok: false, agentRun: null }; },
      cancel: async () => ({ ok: true, agentRun: null }), watchFirstPrompt: () => {},
    });
    const send = store.getState().sendUserMessage({ taskId: TASK_ID, content: PROMPT, turnOrigin: "conversation" });
    expect(store.getState().promptDraftByTask[TASK_ID]?.text).toBe("");
    store.getState().updatePromptDraft({ taskId: TASK_ID, patch: { text: TYPED } });
    release();
    const result = await send;
    expect(result.status).toBe("started");
    expect(starts).toBe(0);
    expect(startedTurns).toBe(1);
    expect(store.getState().promptDraftByTask[TASK_ID]?.text).toBe(TYPED);
  });
}

test("hydration failure preserves newer input and dispatches neither a run nor a native turn", async () => {
    const store = await seedStore();
    let fail!: () => void;
    const ready = new Promise<void>((_, reject) => { fail = () => reject(new Error("load failed")); });
    let starts = 0;
    registerAgentRunBridge({
      activeAgentRun: () => undefined, resolveActiveAgentRun: async () => { await ready; return undefined; },
      start: async () => { starts++; return { ok: false, agentRun: null }; },
      cancel: async () => ({ ok: true, agentRun: null }), watchFirstPrompt: () => {},
    });
    const send = store.getState().sendUserMessage({ taskId: TASK_ID, content: PROMPT, turnOrigin: "conversation" });
    store.getState().updatePromptDraft({ taskId: TASK_ID, patch: { text: TYPED } });
    fail();
    expect((await send).status).toBe("blocked");
    expect(starts).toBe(0);
    expect(startedTurns).toBe(0);
    expect(classifiersStarted).toBe(0);
    expect(store.getState().promptDraftByTask[TASK_ID]?.text).toBe(TYPED);
    expect(store.getState().failedSendsByTask[TASK_ID]?.[0]?.text).toBe(PROMPT);
});

test("leaving a workspace during hydration keeps its unsent prompt recoverable", async () => {
  const store = await seedStore();
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { release = resolve; });
  let starts = 0;
  registerAgentRunBridge({
    activeAgentRun: () => undefined, resolveActiveAgentRun: async () => { await ready; return undefined; },
    start: async () => { starts++; return { ok: false, agentRun: null }; },
    cancel: async () => ({ ok: true, agentRun: null }), watchFirstPrompt: () => {},
  });
  const send = store.getState().sendUserMessage({ taskId: TASK_ID, content: PROMPT, turnOrigin: "conversation" });
  store.setState({ activeWorkspaceId: "other-workspace" });
  release();
  expect((await send).status).toBe("blocked");
  expect(starts).toBe(0);
  expect(startedTurns).toBe(0);
  expect(store.getState().failedSendsByTask[TASK_ID]?.[0]?.text).toBe(PROMPT);
});

test("a long composer request starts a Run with a bounded record and the complete assignment", async () => {
  const app = await seedStore();
  const inputs: AgentRunStartArgs[] = [];
  registerAgentRunBridge({
    activeAgentRun: () => null,
    start: async (input) => {
      inputs.push(input);
      return { ok: true, agentRun: { agentRun: { id: "long-run" } } as never };
    },
    cancel: async () => ({ ok: true, agentRun: null }),
    watchFirstPrompt: () => {},
  });
  const prompt = `${"x".repeat(AGENT_RUN_LIMITS.maxAssignmentChars)} Keep this final instruction.`;
  app.getState().updatePromptDraft({ taskId: TASK_ID, patch: { text: prompt, runtimeOverrides: { autoRouting: false } } });
  expect(await app.getState().sendUserMessage({ taskId: TASK_ID, content: prompt, turnOrigin: "conversation" }))
    .toMatchObject({ status: "run-started" });
  expect(inputs[0]?.assignment).toBe(prompt.slice(0, AGENT_RUN_LIMITS.maxAssignmentChars));
  expect(inputs[0]?.initialContext?.fullAssignment).toBe(prompt);
  expect(startedTurns).toBe(0);
  expect(app.getState().promptDraftByTask[TASK_ID]?.text).toBe("");
});

test("an unsupported provider keeps the Agent draft and reports why it was not sent", async () => {
  const app = await seedStore();
  app.setState((state) => ({
    tasks: state.tasks.map((task) => ({ ...task, provider: "cursor" })),
    draftProvider: "cursor",
  }));
  app.getState().updatePromptDraft({ taskId: TASK_ID, patch: { runtimeOverrides: { autoRouting: false } } });
  expect(await app.getState().sendUserMessage({ taskId: TASK_ID, content: PROMPT, turnOrigin: "conversation" })).toMatchObject({
    status: "blocked",
    message: "Agent runs need Claude or Codex. Switch models or choose Chat to send.",
  });
  expect(startedTurns).toBe(0);
  expect(refuseStart).toBeNull();
  expect(app.getState().promptDraftByTask[TASK_ID]?.text).toBe(PROMPT);
});
