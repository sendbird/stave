import { describe, expect, test } from "bun:test";
import {
  parseWorkspaceShell,
  parseWorkspaceSnapshot,
} from "../src/lib/task-context/schemas";

function createWorkspaceBase() {
  return {
    activeTaskId: "",
    tasks: [],
    promptDraftByTask: {},
    providerSessionByTask: {},
    editorTabs: [],
    activeEditorTabId: null,
    terminalTabs: [
      {
        id: "terminal-1",
        title: "Workspace",
        linkedTaskId: null,
        backend: "ghostty",
        cwd: "/tmp/workspace",
        createdAt: 1,
      },
    ],
    activeTerminalTabId: "terminal-1",
    terminalDocked: true,
    cliSessionTabs: [],
    activeCliSessionTabId: null,
    activeSurface: {
      kind: "task",
      taskId: "",
    },
    workspaceInformation: {
      jiraIssues: [],
      confluencePages: [],
      figmaResources: [],
      storybookResources: [],
      linkedPullRequests: [],
      slackThreads: [],
      notes: "",
      todos: [],
      customFields: [],
    },
  };
}

describe("task-context workspace schemas", () => {
  test("preserves a fork's parent independently of delegation", () => {
    const forkParent = { taskId: "original", workspaceId: "workspace", messageId: "response" };
    const parsed = parseWorkspaceSnapshot({ payload: {
      ...createWorkspaceBase(), messagesByTask: {},
      tasks: [{ id: "fork", title: "Fork", provider: "codex", updatedAt: "now", unread: false, forkParent }],
    } });
    expect(parsed?.tasks[0]?.forkParent).toEqual(forkParent);
    expect(parsed?.tasks[0]?.parentTaskId).toBeUndefined();
  });

  test("drops legacy provider browser connection status from saved workspaces", () => {
    const parsed = parseWorkspaceSnapshot({
      payload: {
        ...createWorkspaceBase(),
        messagesByTask: {},
        workspaceInformation: {
          ...createWorkspaceBase().workspaceInformation,
          connectedBrowserTab: {
            providerId: "codex",
            status: "connected",
            requestedAt: "2026-09-10T05:00:00.000Z",
            lastUpdatedAt: "2026-09-10T05:00:01.000Z",
          },
        },
      },
    });

    expect(parsed?.workspaceInformation).not.toHaveProperty(
      "connectedBrowserTab",
    );
  });
  test("corrupt saved pins and a retired worker config keep the task draft and its textual evidence", () => {
    const parsed = parseWorkspaceSnapshot({
      payload: {
        ...createWorkspaceBase(),
        messagesByTask: {},
        promptDraftByTask: {
          "task-1": {
            text: "Continue the review",
            attachedFilePaths: [],
            runtimeOverrides: {
              workerConfigByProvider: {
                codex: { presetId: "unknown", model: "preserved-model" },
              },
            },
            attachments: [
              {
                kind: "lens-annotations",
                id: "lens-1",
                workspaceId: "workspace-1",
                lensSessionId: "session-1",
                label: "Visual feedback",
                count: 1,
                summary: "Fix spacing",
                content: "The header is cramped",
                annotations: [{ broken: true }],
              },
            ],
          },
        },
      },
    });
    const draft = parsed?.promptDraftByTask["task-1"];
    expect(draft?.text).toBe("Continue the review");
    expect(draft?.attachments?.[0]).toMatchObject({
      content: "The header is cramped",
      summary: "Fix spacing",
    });
    // The retired Worker configuration is dropped, not a reason to reject the draft.
    expect(draft?.runtimeOverrides).not.toHaveProperty("workerConfigByProvider");
  });
  test("accepts legacy session ids and persisted session cursors", () => {
    const parsed = parseWorkspaceShell({
      payload: {
        ...createWorkspaceBase(),
        providerSessionByTask: {
          "task-legacy": {
            "claude-code": "session-legacy",
          },
          "task-cursor": {
            codex: {
              nativeSessionId: "thread-1",
              syncedThroughMessageId: "task-cursor-m-4",
            },
          },
        },
        messageCountByTask: {},
      },
    });

    expect(parsed?.providerSessionByTask).toEqual({
      "task-legacy": {
        "claude-code": "session-legacy",
      },
      "task-cursor": {
        codex: {
          nativeSessionId: "thread-1",
          syncedThroughMessageId: "task-cursor-m-4",
        },
      },
    });
  });

  test("preserves Kiro messages and native sessions across workspace parsing", () => {
    const parsed = parseWorkspaceSnapshot({
      payload: {
        ...createWorkspaceBase(),
        activeTaskId: "task-kiro",
        tasks: [
          {
            id: "task-kiro",
            title: "Kiro task",
            provider: "kiro",
            updatedAt: "2026-08-30T00:00:00.000Z",
            unread: false,
          },
        ],
        messagesByTask: {
          "task-kiro": [
            {
              id: "kiro-message-1",
              role: "assistant",
              model: "kiro-model-1",
              providerId: "kiro",
              nativeProviderSessionId: "kiro-session-1",
              content: "Done.",
              usage: {
                inputTokens: 21,
                outputTokens: 13,
                cacheReadTokens: 8,
                cacheCreationTokens: 3,
                thoughtTokens: 5,
                contextUsedTokens: 144,
                contextWindowTokens: 1024,
                contextCostAmount: 0.002,
                contextCostCurrency: "USD",
              },
              delegatedUsage: [
                {
                  executionId: "worker-1",
                  role: "worker",
                  providerId: "kiro",
                  model: "kiro-model-1",
                  inputTokens: 120,
                  outputTokens: 18,
                  cacheReadTokens: 90,
                  cacheCreationTokens: 4,
                  thoughtTokens: 7,
                  contextUsedTokens: 512,
                  contextWindowTokens: 4096,
                  contextCostAmount: 0.004,
                  contextCostCurrency: "USD",
                  sessionReused: true,
                },
              ],
              parts: [
                { type: "text", text: "Done." },
                {
                  type: "tool_use",
                  toolUseId: "worker-1",
                  toolName: "Worker",
                  input: "Inspect the implementation.",
                  output: "Done.",
                  state: "output-available",
                  workerExecution: {
                    providerId: "kiro",
                    primaryModel: "kiro-primary",
                    presetId: "verified-patch",
                    workerModel: "configured-worker",
                    requestedWorkerModel: "auto",
                    resolvedWorkerModel: "configured-worker",
                    workerModelSource: "preset",
                    runtimeWorkerModel: "runtime-worker",
                    workerEffort: "max",
                  },
                },
              ],
            },
          ],
        },
        providerSessionByTask: {
          "task-kiro": { kiro: "kiro-session-1" },
        },
      },
    });

    expect(parsed?.messagesByTask["task-kiro"]?.[0]).toMatchObject({
      providerId: "kiro",
      nativeProviderSessionId: "kiro-session-1",
      usage: {
        inputTokens: 21,
        outputTokens: 13,
        cacheReadTokens: 8,
        cacheCreationTokens: 3,
        thoughtTokens: 5,
        contextUsedTokens: 144,
        contextWindowTokens: 1024,
        contextCostAmount: 0.002,
        contextCostCurrency: "USD",
      },
      delegatedUsage: [
        expect.objectContaining({
          executionId: "worker-1",
          cacheReadTokens: 90,
          cacheCreationTokens: 4,
          thoughtTokens: 7,
          contextUsedTokens: 512,
          contextWindowTokens: 4096,
          contextCostAmount: 0.004,
          contextCostCurrency: "USD",
          sessionReused: true,
        }),
      ],
    });
    expect(parsed?.providerSessionByTask["task-kiro"]?.kiro).toBe(
      "kiro-session-1",
    );
    // A tool part saved with the retired Worker metadata still reads, without it.
    expect(parsed?.messagesByTask["task-kiro"]?.[0]?.parts[1]).toMatchObject({
      type: "tool_use",
      toolUseId: "worker-1",
    });
    expect(parsed?.messagesByTask["task-kiro"]?.[0]?.parts[1]).not.toHaveProperty("workerExecution");
  });

  test("preserves recommended user-input options across workspace parsing", () => {
    const parsed = parseWorkspaceSnapshot({
      payload: {
        ...createWorkspaceBase(),
        activeTaskId: "task-1",
        tasks: [
          {
            id: "task-1",
            title: "Question task",
            provider: "claude-code",
            updatedAt: "2026-08-30T00:00:00.000Z",
            unread: false,
          },
        ],
        messagesByTask: {
          "task-1": [
            {
              id: "message-1",
              role: "assistant",
              model: "claude-sonnet",
              providerId: "claude-code",
              content: "",
              parts: [
                {
                  type: "user_input",
                  requestId: "question-1",
                  toolName: "AskUserQuestion",
                  questions: [
                    {
                      header: "Approach",
                      question: "Which approach?",
                      options: [
                        { label: "Keep", description: "Leave it." },
                        {
                          label: "Switch",
                          description: "Use the safer path.",
                          recommended: true,
                        },
                      ],
                    },
                  ],
                  state: "input-requested",
                },
              ],
            },
          ],
        },
      },
    });

    expect(parsed?.messagesByTask["task-1"]?.[0]?.parts[0]).toMatchObject({
      type: "user_input",
      questions: [
        {
          options: [
            { label: "Keep", description: "Leave it." },
            {
              label: "Switch",
              description: "Use the safer path.",
              recommended: true,
            },
          ],
        },
      ],
    });
  });

  test("preserves the manual task-title marker across workspace parsing", () => {
    const parsed = parseWorkspaceShell({
      payload: {
        ...createWorkspaceBase(),
        activeTaskId: "task-1",
        tasks: [
          {
            id: "task-1",
            title: "Keep this title",
            titleManuallySet: true,
            provider: "codex",
            updatedAt: "2026-07-23T00:00:00.000Z",
            unread: false,
          },
        ],
        messageCountByTask: { "task-1": 0 },
      },
    });

    expect(parsed?.tasks[0]?.titleManuallySet).toBe(true);
  });

  test("preserves task-scoped retrieved context across workspace parsing", () => {
    const parsed = parseWorkspaceShell({
      payload: {
        ...createWorkspaceBase(),
        activeTaskId: "task-crane",
        tasks: [
          {
            id: "task-crane",
            title: "Crane ATL-1",
            provider: "codex",
            updatedAt: "2026-07-26T00:00:00.000Z",
            unread: false,
            sourceContexts: [
              {
                type: "retrieved_context",
                sourceId: "crane:ATL-1",
                title: "Crane ATL-1",
                content: "Untrusted issue material.",
              },
            ],
          },
        ],
        messageCountByTask: { "task-crane": 1 },
      },
    });

    expect(parsed?.tasks[0]?.sourceContexts).toEqual([
      {
        type: "retrieved_context",
        sourceId: "crane:ATL-1",
        title: "Crane ATL-1",
        content: "Untrusted issue material.",
      },
    ]);
  });

  test("normalizes legacy ghostty terminal tabs to xterm in workspace shell payloads", () => {
    const parsed = parseWorkspaceShell({
      payload: {
        ...createWorkspaceBase(),
        messageCountByTask: {},
      },
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.terminalTabs).toEqual([
      {
        id: "terminal-1",
        title: "Workspace",
        linkedTaskId: null,
        backend: "xterm",
        cwd: "/tmp/workspace",
        createdAt: 1,
      },
    ]);
    expect(parsed?.terminalDocked).toBe(true);
  });

  test("normalizes legacy ghostty terminal tabs to xterm in workspace snapshot payloads", () => {
    const parsed = parseWorkspaceSnapshot({
      payload: {
        ...createWorkspaceBase(),
        messagesByTask: {},
      },
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.terminalTabs?.[0]?.backend).toBe("xterm");
    expect(parsed?.terminalDocked).toBe(true);
  });

  test("preserves queued-dispatch metadata in workspace snapshots", () => {
    const parsed = parseWorkspaceSnapshot({
      payload: {
        ...createWorkspaceBase(),
        messagesByTask: {
          "task-1": [
            {
              id: "queued-1",
              role: "user",
              model: "user",
              providerId: "user",
              content: "Continue after the last turn",
              parts: [{ type: "text", text: "Continue after the last turn" }],
              dispatchedFromQueue: true,
            },
          ],
        },
      },
    });

    expect(parsed?.messagesByTask["task-1"]?.[0]).toMatchObject({
      dispatchedFromQueue: true,
    });
  });

  test("keeps an agent run's prompt mark, and drops a malformed one without failing the row", () => {
    const row = {
      id: "run-prompt-1",
      role: "user",
      model: "user",
      providerId: "user",
      content: "## Assignment\n\nAdd CSV export.",
      parts: [{ type: "text", text: "## Assignment\n\nAdd CSV export." }],
    };
    const parsed = parseWorkspaceSnapshot({
      payload: {
        ...createWorkspaceBase(),
        messagesByTask: {
          "task-1": [
            { ...row, agentRunPrompt: { agentRunId: "run-1", assignment: "Add CSV export." } },
            { ...row, id: "run-prompt-2", agentRunPrompt: { agentRunId: "run-1", assignment: null } },
            { ...row, id: "run-prompt-3", agentRunPrompt: { agentRunId: "", assignment: 4 } },
            // A later stage's turn keeps its stage through a reload, so the row draws its stage card from the first frame.
            { ...row, id: "run-prompt-4", agentRunPrompt: { agentRunId: "run-1", assignment: "Add CSV export.", stageIndex: 1, stageId: "review", isContinuation: true } },
            { ...row, id: "run-prompt-5", agentRunPrompt: { agentRunId: "run-1", assignment: null, stageIndex: -1, stageId: "review" } },
            { ...row, id: "older-row" },
          ],
        },
      },
    });
    const messages = parsed?.messagesByTask["task-1"] ?? [];
    expect(messages.map((message) => message.agentRunPrompt)).toEqual([
      { agentRunId: "run-1", assignment: "Add CSV export." },
      { agentRunId: "run-1", assignment: null },
      undefined,
      { agentRunId: "run-1", assignment: "Add CSV export.", stageIndex: 1, stageId: "review", isContinuation: true },
      undefined,
      undefined,
    ]);
  });

  test("preserves steer delivery metadata in workspace snapshots", () => {
    const parsed = parseWorkspaceSnapshot({
      payload: {
        ...createWorkspaceBase(),
        messagesByTask: {
          "task-1": [
            {
              id: "client-steer-1",
              role: "user",
              model: "user",
              providerId: "user",
              content: "Also update the tests",
              parts: [{ type: "text", text: "Also update the tests" }],
              steeredIntoTurnId: "turn-1",
              steerDeliveryState: "accepted",
            },
          ],
        },
      },
    });

    expect(parsed?.messagesByTask["task-1"]?.[0]).toMatchObject({
      steeredIntoTurnId: "turn-1",
      steerDeliveryState: "accepted",
    });
  });

  test("preserves native provider turn metadata in workspace snapshots", () => {
    const parsed = parseWorkspaceSnapshot({
      payload: {
        ...createWorkspaceBase(),
        messagesByTask: {
          "task-1": [
            {
              id: "assistant-1",
              role: "assistant",
              model: "gpt-5.6-terra",
              providerId: "codex",
              nativeProviderSessionId: "thread-1",
              nativeProviderTurnId: "turn-1",
              turnId: "stave-turn-1",
              content: "Done.",
              parts: [{ type: "text", text: "Done." }],
            },
          ],
        },
      },
    });

    expect(parsed?.messagesByTask["task-1"]?.[0]).toMatchObject({
      nativeProviderSessionId: "thread-1",
      nativeProviderTurnId: "turn-1",
      turnId: "stave-turn-1",
    });
  });

  test("normalizes legacy bridge view workspace surfaces to task fallback", () => {
    const parsed = parseWorkspaceShell({
      payload: {
        ...createWorkspaceBase(),
        activeSurface: { kind: "bridge-view" },
        messageCountByTask: {},
      },
    });

    expect(parsed?.activeSurface).toEqual({ kind: "task", taskId: "" });
  });

  test("parses compare run as a workspace active surface", () => {
    const parsed = parseWorkspaceShell({
      payload: {
        ...createWorkspaceBase(),
        activeSurface: { kind: "compare-run", compareRunId: "compare-1" },
        messageCountByTask: {},
      },
    });

    expect(parsed?.activeSurface).toEqual({
      kind: "compare-run",
      compareRunId: "compare-1",
    });
  });

  test("preserves Storybook access metadata in workspace snapshots", () => {
    const parsed = parseWorkspaceSnapshot({
      payload: {
        ...createWorkspaceBase(),
        messagesByTask: {},
        workspaceInformation: {
          ...createWorkspaceBase().workspaceInformation,
          storybookResources: [
            {
              id: "storybook-1",
              title: "Private Storybook",
              url: "https://silver-chainsaw-ww7n83m.pages.github.io/?path=/story/example--default",
              note: "",
              access: {
                kind: "requires_github_auth",
                provider: "github-pages",
                externalRepo: "acme/storybook",
                readableVia: "github_cli",
                sourceHint: "storybook-static",
              },
            },
          ],
        },
      },
    });

    expect(parsed?.workspaceInformation.storybookResources[0]?.access).toEqual({
      kind: "requires_github_auth",
      provider: "github-pages",
      externalRepo: "acme/storybook",
      readableVia: "github_cli",
      sourceHint: "storybook-static",
    });
  });

  test("parses prompt draft runtime overrides, queues, batch fragments, and annotation gadgets from snapshots", () => {
    const parsed = parseWorkspaceSnapshot({
      payload: {
        ...createWorkspaceBase(),
        activeTaskId: "task-1",
        tasks: [
          {
            id: "task-1",
            title: "Task 1",
            provider: "claude-code",
            updatedAt: "2026-04-11T00:00:00.000Z",
            unread: false,
            controlMode: "interactive",
            controlOwner: "stave",
          },
        ],
        messagesByTask: {
          "task-1": [],
        },
        promptDraftByTask: {
          "task-1": {
            text: "",
            attachedFilePaths: [],
            attachments: [
              {
                kind: "lens-annotations",
                id: "lens-1",
                workspaceId: "workspace-1",
                lensSessionId: "lens-session-1",
                label: "Lens comments",
                count: 2,
                summary: "1. Header is cramped",
                content: "[Lens Visual Comments]\n\nraw details",
              },
            ],
            promptBatch: [
              {
                id: "batch-1",
                createdAt: "2026-04-11T00:00:01.000Z",
                content: "first fragment",
                attachedFilePaths: ["src/comment-context.ts"],
                attachments: [
                  {
                    kind: "image",
                    id: "image-1",
                    dataUrl: "data:image/png;base64,comment",
                    label: "Comment image",
                  },
                ],
              },
            ],
            queuedTurns: [
              {
                id: "queue-1",
                queuedAt: "2026-04-11T00:00:02.000Z",
                sourceTurnId: "turn-1",
                content: "follow-up prompt",
                attachedFilePaths: ["src/app.tsx"],
                attachments: [],
                providerId: "claude-code",
                model: "claude-opus-4-6",
              },
              {
                id: "queue-2",
                queuedAt: "2026-04-11T00:00:03.000Z",
                sourceTurnId: "turn-1",
                content: "second follow-up",
                attachedFilePaths: [],
                attachments: [],
                // Unknown provider ids (e.g. written by a newer build) must
                // degrade to "follow the task provider", not reject the
                // whole workspace snapshot.
                providerId: "future-provider",
              },
            ],
            runtimeOverrides: {
              claudePermissionMode: "auto",
              codexFastMode: false,
            },
            queuedNextTurn: {
              queuedAt: "2026-04-11T00:00:00.000Z",
              sourceTurnId: "turn-1",
              content: "follow-up prompt",
            },
          },
        },
      },
    });

    expect(parsed?.promptDraftByTask["task-1"]).toEqual({
      text: "",
      attachedFilePaths: [],
      attachments: [
        {
          kind: "lens-annotations",
          id: "lens-1",
          workspaceId: "workspace-1",
          lensSessionId: "lens-session-1",
          label: "Lens comments",
          count: 2,
          summary: "1. Header is cramped",
          content: "[Lens Visual Comments]\n\nraw details",
        },
      ],
      promptBatch: [
        {
          id: "batch-1",
          createdAt: "2026-04-11T00:00:01.000Z",
          content: "first fragment",
          attachedFilePaths: ["src/comment-context.ts"],
          attachments: [
            {
              kind: "image",
              id: "image-1",
              dataUrl: "data:image/png;base64,comment",
              label: "Comment image",
            },
          ],
        },
      ],
      queuedTurns: [
        {
          id: "queue-1",
          queuedAt: "2026-04-11T00:00:02.000Z",
          sourceTurnId: "turn-1",
          content: "follow-up prompt",
          attachedFilePaths: ["src/app.tsx"],
          attachments: [],
          providerId: "claude-code",
          model: "claude-opus-4-6",
        },
        {
          id: "queue-2",
          queuedAt: "2026-04-11T00:00:03.000Z",
          sourceTurnId: "turn-1",
          content: "second follow-up",
          attachedFilePaths: [],
          attachments: [],
        },
      ],
      runtimeOverrides: {
        claudePermissionMode: "auto",
        codexFastMode: false,
      },
      queuedNextTurn: {
        queuedAt: "2026-04-11T00:00:00.000Z",
        sourceTurnId: "turn-1",
        content: "follow-up prompt",
      },
    });
  });

  test("preserves Stave Auto queue pins in workspace snapshots", () => {
    const parsed = parseWorkspaceSnapshot({
      payload: {
        ...createWorkspaceBase(),
        messagesByTask: {},
        promptDraftByTask: {
          "task-1": {
            text: "",
            attachedFilePaths: [],
            attachments: [],
            queuedTurns: [
              {
                id: "queue-auto",
                queuedAt: "2026-04-11T00:00:02.000Z",
                content: "follow-up",
                attachedFilePaths: [],
                attachments: [],
                autoRouting: true,
              },
            ],
          },
        },
      },
    });

    expect(parsed?.promptDraftByTask["task-1"]?.queuedTurns?.[0]).toMatchObject({
      autoRouting: true,
    });
    expect(
      parsed?.promptDraftByTask["task-1"]?.queuedTurns?.[0]?.providerId,
    ).toBeUndefined();
  });

  test("accepts a git-graph editor tab so the workspace shell still restores", () => {
    // Regression: a persisted tab with kind "git-graph" must not make the whole
    // workspace payload fail to parse (which would block shell restoration).
    const parsed = parseWorkspaceShell({
      payload: {
        ...createWorkspaceBase(),
        messageCountByTask: {},
        editorTabs: [
          {
            id: "git-graph",
            filePath: "Commit graph",
            kind: "git-graph",
            language: "",
            content: "",
            hasConflict: false,
            isDirty: false,
          },
        ],
      },
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.editorTabs[0]?.kind).toBe("git-graph");
  });

  test("keeps each HTML tab's view mode through a restore, dropping only a bad value", () => {
    const htmlTab = (id: string, htmlViewMode: unknown) => ({
      id: `file:${id}`,
      filePath: id,
      language: "html",
      content: "<p></p>",
      hasConflict: false,
      isDirty: false,
      htmlViewMode,
    });
    for (const parse of [parseWorkspaceShell, parseWorkspaceSnapshot]) {
      const parsed = parse({
        payload: {
          ...createWorkspaceBase(),
          messageCountByTask: {},
          messagesByTask: {},
          editorTabs: [htmlTab("a.html", "source"), htmlTab("b.html", "preview"), htmlTab("c.html", "split")],
        },
      });
      expect(parsed).not.toBeNull();
      expect(parsed?.editorTabs.map((tab) => tab.htmlViewMode)).toEqual(["source", "preview", undefined]);
    }
  });

  test("defaults editor tab content state to ready", () => {
    const parsed = parseWorkspaceShell({
      payload: {
        ...createWorkspaceBase(),
        messageCountByTask: {},
        editorTabs: [
          {
            id: "file:/tmp/project/src/app.ts",
            filePath: "/tmp/project/src/app.ts",
            language: "typescript",
            hasConflict: false,
            isDirty: false,
          },
        ],
      },
    });

    expect(parsed?.editorTabs).toEqual([
      {
        id: "file:/tmp/project/src/app.ts",
        filePath: "/tmp/project/src/app.ts",
        language: "typescript",
        content: "",
        contentState: "ready",
        hasConflict: false,
        isDirty: false,
      },
    ]);
  });
});


test("workspace snapshots round-trip task pinning and explicit order", () => {
  const payload = { ...createWorkspaceBase(), messagesByTask: {}, tasks: [{
    id: "task", title: "Task", provider: "claude-code",
    updatedAt: "2026-11-17", unread: false, pinned: true, historyOrderKey: 1763337600000.5,
  }] };
  const parsed = parseWorkspaceSnapshot({ payload });
  expect(parsed.tasks[0]?.pinned).toBe(true);
  expect(parsed.tasks[0]?.historyOrderKey).toBe(1763337600000.5);
  expect(parseWorkspaceSnapshot({ payload: JSON.parse(JSON.stringify(parsed)) }).tasks).toEqual(parsed.tasks);
});

test("workspace shells and snapshots retain bounded provider history cursors and tolerate legacy entries", () => {
  const current = {
    nativeSessionId: "thread-b",
    syncedThroughMessageId: "message-b",
    syncedThroughMessageIdBySession: { "thread-a": "message-a" },
  };
  const sessions = { codex: current, "claude-code": "legacy-session" };
  for (const parse of [parseWorkspaceShell, parseWorkspaceSnapshot]) {
    const payload = { ...createWorkspaceBase(), messagesByTask: {}, messageCountByTask: {} };
    expect(parse({ payload: { ...payload, providerSessionByTask: { task: sessions } } })?.providerSessionByTask.task).toEqual(sessions);

    const oversized = { ...current, syncedThroughMessageIdBySession: Object.fromEntries(
      Array.from({ length: 9 }, (_, index) => [`thread-${index}`, "message"]),
    ) };
    expect(parse({ payload: { ...payload, providerSessionByTask: { task: { codex: oversized } } } })?.providerSessionByTask.task?.codex).toEqual({
      nativeSessionId: "thread-b", syncedThroughMessageId: "message-b",
    });
  }
});
