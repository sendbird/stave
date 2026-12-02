import { afterEach, expect, test } from "bun:test";
import { createWorkspaceTurnSummaryGenerator } from "../src/store/workspace-turn-summary-runtime";
import { defaultSettings } from "../src/store/app-settings";
import {
  DEFAULT_REPOSITORY_MEMORY_SETTINGS,
  type RepositoryMemorySettings,
} from "../src/lib/repository-memory-settings";
import type { AppState } from "../src/store/app-store.types";
import { emptyRateLimitsSnapshot } from "../src/lib/providers/account-usage-block";

const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => {
  if (previousWindow)
    Object.defineProperty(globalThis, "window", previousWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

async function generate(
  policy: RepositoryMemorySettings | null,
  statePatch: Partial<AppState> = {},
) {
  const prompts: string[] = [];
  const models: (string | undefined)[] = [];
  const toolless: (boolean | undefined)[] = [];
  const writes: unknown[] = [];
  const summaries: unknown[] = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      api: {
        repositoryMemory: {
          getSettings: async () =>
            policy ? { ok: true, settings: policy } : { ok: false },
        },
        provider: {
          streamTurn: (args: { prompt: string; runtimeOptions?: { model?: string; toolsDisabled?: boolean } }) => {
            prompts.push(args.prompt);
            models.push(args.runtimeOptions?.model);
            toolless.push(args.runtimeOptions?.toolsDisabled);
            return [];
          },
        },
      },
    },
  });
  const state = {
    repositoryPath: "/tmp/memory-summary",
    activeWorkspaceId: "active",
    workspacePathById: { workspace: "/tmp/memory-summary/worktree" },
    workspaceDefaultById: {},
    settings: defaultSettings,
    ...statePatch,
    workspaceRuntimeCacheById: {
      workspace: {
        workspaceInformation: {},
        tasks: [{ id: "task", title: "Session recovery", provider: "codex" }],
        messagesByTask: {
          task: [
            { role: "user", content: "Fix recovery." },
            {
              role: "assistant",
              content: "Validated cache epochs before restoring.",
            },
          ],
        },
      },
    },
  } as unknown as AppState;
  const done = Promise.withResolvers<void>();
  const run = createWorkspaceTurnSummaryGenerator({
    getState: () => state,
    applySummary: (args) => {
      summaries.push(args);
      done.resolve();
    },
    rememberDurableFacts: (args) => writes.push(args),
    collectProviderEvents: async () => [
      {
        type: "text",
        text: JSON.stringify({
          requestSummary: "Fix recovery",
          workSummary: "Validated epochs",
          durableFacts: [
            {
              kind: "gotcha",
              content: "Validate the cache epoch before restoring.",
            },
          ],
        }),
      },
    ],
  });
  run({ workspaceId: "workspace", repositoryPath: "/tmp/memory-summary", taskId: "task", turnId: "turn" });
  await done.promise;
  return { prompts, models, writes, summaries, toolless };
}

test("summary tries an available fallback when the preferred model quota is exhausted", async () => {
  const snapshot = emptyRateLimitsSnapshot();
  snapshot.claude = {
    source: "oauth",
    session: { usedPercent: 10, resetsAt: null },
    weekly: { usedPercent: 20, resetsAt: null },
    fableWeekly: { usedPercent: 100, resetsAt: null },
    error: null,
  };
  const result = await generate(null, {
    rateLimitsSnapshot: snapshot,
    settings: {
      ...defaultSettings,
      blockTurnsWhenAccountLimitReached: true,
      auxiliaryInferencePolicy: {
        ...defaultSettings.auxiliaryInferencePolicy,
        turnSummary: {
          ...defaultSettings.auxiliaryInferencePolicy.turnSummary,
          enabled: true,
          providerId: "claude-code",
          model: "claude-fable-5-1",
          fallbackModel: "claude-sonnet-4-6",
        },
      },
    },
  });
  expect(result.models).toEqual(["claude-sonnet-4-6"]);
  expect(result.summaries).toHaveLength(1);
});

test("summary generation uses the saved collection template in its existing call and forwards its revision", async () => {
  const result = await generate({
    ...DEFAULT_REPOSITORY_MEMORY_SETTINGS,
    collectAutomatically: true,
    revision: 7,
    collectionTemplate: "Collect session recovery pitfalls only.",
  });
  expect(result.prompts).toHaveLength(1);
  expect(result.prompts[0]).toContain(
    "Collect session recovery pitfalls only.",
  );
  expect(result.summaries).toHaveLength(1);
  expect(result.writes).toEqual([
    {
      repositoryPath: "/tmp/memory-summary",
      taskId: "task",
      turnId: "turn",
      collectionRevision: 7,
      facts: [
        {
          kind: "gotcha",
          content: "Validate the cache epoch before restoring.",
        },
      ],
    },
  ]);
});

test("disabled or unavailable collection still summarizes but never persists model-proposed memories", async () => {
  for (const policy of [
    null,
    { ...DEFAULT_REPOSITORY_MEMORY_SETTINGS, collectAutomatically: false },
  ]) {
    const result = await generate(policy);
    expect(result.prompts[0]).toContain("durableFacts: []");
    expect(result.summaries).toHaveLength(1);
    expect(result.writes).toEqual([]);
  }
});

test("the summary runs as a tool-less turn on either provider", async () => {
  for (const providerId of ["claude-code", "codex"] as const) {
    const result = await generate(null, {
      settings: {
        ...defaultSettings,
        auxiliaryInferencePolicy: {
          ...defaultSettings.auxiliaryInferencePolicy,
          turnSummary: { ...defaultSettings.auxiliaryInferencePolicy.turnSummary, enabled: true, providerId },
        },
      },
    });
    expect(result.toolless.length).toBeGreaterThan(0);
    expect(result.toolless.every((value) => value === true)).toBe(true);
  }
});
