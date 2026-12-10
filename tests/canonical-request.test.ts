import { prepareCodexImageAwareTurnInput } from "../electron/providers/native-image-input";
import { buildProviderTurnPromptWithHistoryReplay } from "@/lib/providers/provider-request-translators";
import { describe, expect, test } from "bun:test";
import {
  MAX_FILE_CONTEXT_CONTENT_CHARS,
  MAX_PROVIDER_APPROVAL_DESCRIPTION_CHARS,
  MAX_PROVIDER_MESSAGE_PARTS,
} from "@/lib/file-context-sanitization";
import {
  buildCanonicalConversationRequest,
  buildLegacyPromptFromCanonicalRequest,
  FIRST_TURN_ONLY_RETRIEVED_CONTEXT_SOURCE_IDS,
} from "@/lib/providers/canonical-request";
import {
  STAVE_CURRENT_TASK_AWARENESS_SOURCE_ID,
  STAVE_LATEST_TURN_SUMMARY_SOURCE_ID,
  STAVE_WORKSPACE_GUIDANCE_SOURCE_ID,
  STAVE_WORKSPACE_INFORMATION_SOURCE_ID,
} from "@/lib/task-context/current-task-awareness";
import type { ChatMessage } from "@/types/chat";
import { StreamTurnArgsSchema } from "../electron/main/ipc/schemas";

const history: ChatMessage[] = [
  {
    id: "user-1",
    role: "user",
    model: "user",
    providerId: "user",
    content: "Summarize the repo status.",
    parts: [{ type: "text", text: "Summarize the repo status." }],
  },
  {
    id: "assistant-1",
    role: "assistant",
    model: "gpt-5.4",
    providerId: "codex",
    content: "1. Check git status\n2. Review recent changes",
    parts: [
      { type: "text", text: "1. Check git status\n2. Review recent changes" },
    ],
  },
];

const skillContext = {
  id: "local:shared:stave-release",
  slug: "stave-release",
  name: "stave-release",
  description: "Prepare a release PR.",
  scope: "local" as const,
  provider: "shared" as const,
  path: "/tmp/stave-release/SKILL.md",
  invocationToken: "$stave-release",
  instructions:
    "Use this skill to create a versioned release PR for the Stave repository.",
};

describe("canonical request builder", () => {
  test("builds a provider-agnostic request snapshot from task history and current input", () => {
    const request = buildCanonicalConversationRequest({
      turnId: "turn-1",
      taskId: "task-1",
      workspaceId: "workspace-1",
      providerId: "codex",
      model: "gpt-5.4",
      history,
      userInput: "Proceed with step 1.",
      mode: "chat",
      fileContexts: [
        {
          filePath: "src/store/app.store.ts",
          content: "const answer = 42;",
          language: "ts",
          instruction: "Focus on the provider request path.",
        },
      ],
      nativeSessionId: "thread_123",
    });

    expect(request.target).toEqual({
      providerId: "codex",
      model: "gpt-5.4",
    });
    expect(request.mode).toBe("chat");
    expect(request.history).toHaveLength(2);
    expect(request.input.content).toBe("Proceed with step 1.");
    expect(request.contextParts).toEqual([
      {
        type: "file_context",
        filePath: "src/store/app.store.ts",
        content: "const answer = 42;",
        language: "ts",
        instruction: "Focus on the provider request path.",
      },
    ]);
    expect(request.resume).toEqual({
      nativeSessionId: "thread_123",
    });
  });

  test("drops unknown legacy message parts before IPC validation", () => {
    const legacyPart = {
      type: "stave_processing",
      strategy: "direct",
      reason: "General task",
    } as never;
    const request = buildCanonicalConversationRequest({
      providerId: "codex",
      model: "gpt-5.4",
      history: [
        {
          id: "assistant-legacy-part",
          role: "assistant",
          model: "gpt-5.4",
          providerId: "codex",
          content: "Done.",
          parts: [legacyPart, { type: "text", text: "Done." }],
        },
      ],
      userInput: "Continue.",
    });

    expect(request.history[0]?.parts).toEqual([
      { type: "text", text: "Done." },
    ]);
    expect(
      StreamTurnArgsSchema.safeParse({
        providerId: "codex",
        prompt: "Continue.",
        conversation: request,
        runtimeOptions: {},
      }).success,
    ).toBe(true);
  });

  test("keeps a long agent turn within the request part limit", () => {
    const toolParts = Array.from({ length: 1_252 }, (_, index) => ({
      type: "tool_use" as const, toolUseId: `tool-${index}`, toolName: "Bash", input: `echo ${index}`, state: "output-available" as const,
    }));
    const request = buildCanonicalConversationRequest({
      providerId: "claude-code",
      history: [
        { id: "short", role: "assistant", model: "m", providerId: "claude-code", content: "Ok.", parts: [{ type: "text", text: "Ok." }] },
        {
          id: "long-agent-turn", role: "assistant", model: "m", providerId: "claude-code", content: "Report.",
          parts: [...toolParts, { type: "text", text: "Report." }],
        },
      ],
      userInput: "Continue.",
    });

    expect(request.history[0]?.parts).toEqual([{ type: "text", text: "Ok." }]);
    const parts = request.history[1]?.parts ?? [];
    expect(parts).toHaveLength(MAX_PROVIDER_MESSAGE_PARTS);
    expect(parts[0]).toEqual({ type: "text", text: "[754 earlier parts of this message were omitted to fit the request limit.]" });
    expect(parts.at(-2)).toMatchObject({ toolUseId: "tool-1251" });
    expect(parts.at(-1)).toEqual({ type: "text", text: "Report." });
    expect(StreamTurnArgsSchema.safeParse({
      providerId: "claude-code", prompt: "Continue.", conversation: request, runtimeOptions: {},
    }).success).toBe(true);
  });

  test("carries the provider session cursor only with a native session id", () => {
    const resumed = buildCanonicalConversationRequest({
      providerId: "codex",
      history,
      userInput: "Continue.",
      nativeSessionId: "thread-1",
      syncedThroughMessageId: "assistant-1",
    });
    expect(resumed.resume).toEqual({
      nativeSessionId: "thread-1",
      syncedThroughMessageId: "assistant-1",
    });

    const fresh = buildCanonicalConversationRequest({
      providerId: "codex",
      history,
      userInput: "Start fresh.",
      syncedThroughMessageId: "assistant-1",
    });
    expect(fresh.resume).toBeUndefined();
  });

  test("rebuilds the current legacy prompt from the canonical request history and input", () => {
    const request = buildCanonicalConversationRequest({
      taskId: "task-1",
      workspaceId: "workspace-1",
      providerId: "codex",
      model: "gpt-5.4",
      history,
      userInput: "Add a migration plan.",
      mode: "chat",
    });

    const prompt = buildLegacyPromptFromCanonicalRequest({
      request,
    });

    expect(prompt).toContain("[Stave Workspace Context]");
    expect(prompt).toContain("workspaceId: workspace-1");
    expect(prompt).toContain("taskId: task-1");
    expect(prompt).toContain("workspacePlanDirectory: .stave/context/plans");
    expect(prompt).toContain(
      "newWorkspacePlanFiles: .stave/context/plans/<taskIdPrefix>_<timestamp>.md",
    );
    expect(prompt).toContain(
      "handoffConvention: write plan files (not workspace notes) when handing off to a new workspace",
    );
    expect(prompt).toContain(
      "workspaceDocuments: when the user asks for a plan, spec, report, or proposal they can revise, write it to .stave/context/plans/",
    );
    expect(prompt).toContain("never reply with only a path");
    expect(prompt).toContain("decisionCheckpoints: ");
    expect(prompt).toContain("[Task Shared Context]");
    expect(prompt).toContain("assistant: 1. Check git status");
    expect(prompt).toContain("[Current User Input]");
    expect(prompt).toContain("Add a migration plan.");
  });

  test("includes image attachment data in the legacy provider prompt", () => {
    const dataUrl = "data:image/png;base64,abc123";
    const request = buildCanonicalConversationRequest({
      providerId: "claude-code",
      model: "claude-sonnet-4-6",
      history: [],
      userInput: "What is in this image?",
      mode: "chat",
      imageContexts: [
        {
          dataUrl,
          label: "Visual comment 1",
          mimeType: "image/png",
        },
      ],
    });

    const prompt = buildLegacyPromptFromCanonicalRequest({ request });

    expect(prompt).toContain("[Image Attachment]");
    expect(prompt).toContain("label: Visual comment 1");
    expect(prompt).toContain("type: image/png");
    expect(prompt).toContain(`dataUrl: ${dataUrl}`);
  });

  test("prefers the trailing response text over accumulated assistant commentary", () => {
    const request = buildCanonicalConversationRequest({
      providerId: "codex",
      model: "gpt-5.4",
      history: [
        {
          id: "assistant-commentary",
          role: "assistant",
          model: "gpt-5.4",
          providerId: "codex",
          content: "Inspecting the renderer.Final answer.",
          parts: [
            {
              type: "text",
              text: "Inspecting the renderer.",
              segmentId: "commentary-1",
            },
            {
              type: "tool_use",
              toolUseId: "todo-1",
              toolName: "TodoWrite",
              input: '{"todos":[]}',
              state: "output-available",
            },
            { type: "text", text: "Final answer.", segmentId: "final-1" },
          ],
        },
      ],
      userInput: "Continue.",
      mode: "chat",
    });

    expect(request.history[0]?.content).toBe("Final answer.");

    const prompt = buildLegacyPromptFromCanonicalRequest({ request });
    expect(prompt).toContain("assistant: Final answer.");
    expect(prompt).not.toContain(
      "assistant: Inspecting the renderer.Final answer.",
    );
  });

  test("prefers the last provider text segment when Codex emits commentary before the final answer", () => {
    const request = buildCanonicalConversationRequest({
      providerId: "codex",
      model: "gpt-5.4",
      history: [
        {
          id: "assistant-commentary",
          role: "assistant",
          model: "gpt-5.4",
          providerId: "codex",
          content: "Inspecting the renderer.Final answer.",
          parts: [
            {
              type: "text",
              text: "Inspecting the renderer.",
              segmentId: "commentary-1",
            },
            { type: "text", text: "Final answer.", segmentId: "final-1" },
          ],
        },
      ],
      userInput: "Continue.",
      mode: "chat",
    });

    expect(request.history[0]?.content).toBe("Final answer.");
  });

  test("marks skill-only invocations explicitly instead of serializing an empty current input", () => {
    const request = buildCanonicalConversationRequest({
      providerId: "claude-code",
      model: "claude-sonnet-4-6",
      history,
      userInput: "",
      mode: "chat",
      skillContexts: [skillContext],
    });

    const prompt = buildLegacyPromptFromCanonicalRequest({
      request,
    });

    expect(prompt).toContain("[Activated Skills]");
    expect(prompt).toContain("[Current User Input]");
    expect(prompt).toContain("(none)");
    expect(prompt).toContain("[Skill Invocation]");
    expect(prompt).toContain(
      "The user intentionally activated one or more skills without additional text.",
    );
  });

  test("sanitizes oversized historical and current file context payloads", () => {
    const oversizedImagePayload = `data:image/svg+xml;base64,${"a".repeat(MAX_FILE_CONTEXT_CONTENT_CHARS + 128)}`;
    const oversizedTextPayload = "b".repeat(
      MAX_FILE_CONTEXT_CONTENT_CHARS + 256,
    );
    const request = buildCanonicalConversationRequest({
      providerId: "codex",
      model: "gpt-5.4",
      history: [
        {
          id: "user-oversized",
          role: "user",
          model: "user",
          providerId: "user",
          content: "",
          parts: [
            {
              type: "file_context",
              filePath: "public/unnamed88.svg",
              content: oversizedImagePayload,
              language: "svg",
            },
          ],
        },
      ],
      userInput: "Try again.",
      mode: "chat",
      fileContexts: [
        {
          filePath: "notes/large.md",
          content: oversizedTextPayload,
          language: "md",
        },
      ],
    });

    const historyPart = request.history[0]?.parts[0];
    expect(historyPart).toBeDefined();
    expect(historyPart?.type).toBe("file_context");
    if (historyPart?.type !== "file_context") {
      throw new Error("expected file_context history part");
    }
    expect(historyPart.content).not.toContain("data:image/svg+xml;base64");
    expect(historyPart.content).toContain("image payload omitted");
    expect(historyPart.content.length).toBeLessThanOrEqual(
      MAX_FILE_CONTEXT_CONTENT_CHARS,
    );

    const contextPart = request.contextParts[0];
    expect(contextPart).toBeDefined();
    expect(contextPart?.type).toBe("file_context");
    if (!contextPart || contextPart.type !== "file_context") {
      throw new Error("expected file_context context part");
    }
    expect(contextPart.content).toContain("content truncated");
    expect(contextPart.content.length).toBeLessThanOrEqual(
      MAX_FILE_CONTEXT_CONTENT_CHARS,
    );
  });

  test("sanitizes oversized historical tool outputs before serializing history", () => {
    const oversizedToolOutput = "o".repeat(
      MAX_FILE_CONTEXT_CONTENT_CHARS + 512,
    );
    const request = buildCanonicalConversationRequest({
      providerId: "codex",
      model: "gpt-5.4",
      history: [
        {
          id: "assistant-oversized-tool",
          role: "assistant",
          model: "gpt-5.4",
          providerId: "codex",
          content: "",
          parts: [
            {
              type: "tool_use",
              toolUseId: "tool-1",
              toolName: "bash",
              input: "cat huge.log",
              output: oversizedToolOutput,
              state: "output-available",
            },
          ],
        },
      ],
      userInput: "Summarize that result.",
      mode: "chat",
    });

    const historyPart = request.history[0]?.parts[0];
    expect(historyPart?.type).toBe("tool_use");
    if (!historyPart || historyPart.type !== "tool_use") {
      throw new Error("expected tool_use history part");
    }
    expect(historyPart.output).toContain("tool output truncated");
    expect(historyPart.output?.length).toBeLessThanOrEqual(
      MAX_FILE_CONTEXT_CONTENT_CHARS,
    );
  });

  test("sanitizes oversized approval descriptions before serializing history", () => {
    const oversizedApprovalDescription = "Input: ".concat(
      "x".repeat(MAX_PROVIDER_APPROVAL_DESCRIPTION_CHARS + 512),
    );
    const request = buildCanonicalConversationRequest({
      providerId: "claude-code",
      model: "claude-sonnet-4-6",
      history: [
        {
          id: "assistant-approval",
          role: "assistant",
          model: "claude-sonnet-4-6",
          providerId: "claude-code",
          content: "",
          parts: [
            {
              type: "approval",
              toolName: "Bash",
              requestId: "approval-1",
              description: oversizedApprovalDescription,
              state: "approval-requested",
            },
          ],
        },
      ],
      userInput: "continue",
      mode: "chat",
    });

    const historyPart = request.history[0]?.parts[0];
    expect(historyPart?.type).toBe("approval");
    if (!historyPart || historyPart.type !== "approval") {
      throw new Error("expected approval history part");
    }
    expect(historyPart.description).toContain("approval description truncated");
    expect(historyPart.description.length).toBeLessThanOrEqual(
      MAX_PROVIDER_APPROVAL_DESCRIPTION_CHARS,
    );
  });
});

describe("first-turn-only retrieved context gating", () => {
  const contextParts = [
    {
      type: "retrieved_context" as const,
      sourceId: STAVE_CURRENT_TASK_AWARENESS_SOURCE_ID,
      title: "Current Stave Task Context",
      content: "IDENTITY_BLOCK",
    },
    {
      type: "retrieved_context" as const,
      sourceId: STAVE_WORKSPACE_GUIDANCE_SOURCE_ID,
      title: "Stave Workspace Guidance",
      content: "GUIDANCE_BLOCK",
    },
    {
      type: "retrieved_context" as const,
      sourceId: STAVE_WORKSPACE_INFORMATION_SOURCE_ID,
      title: "Stave Workspace Information",
      content: "INFORMATION_BLOCK",
    },
    {
      type: "retrieved_context" as const,
      sourceId: STAVE_LATEST_TURN_SUMMARY_SOURCE_ID,
      title: "Latest Turn Summary",
      content: "TURN_SUMMARY_BLOCK",
    },
  ];

  function buildRequest() {
    return buildCanonicalConversationRequest({
      taskId: "task-1",
      workspaceId: "workspace-1",
      providerId: "claude-code",
      history: [],
      userInput: "continue",
      retrievedContextParts: contextParts,
    });
  }

  test("keeps every block on an unprimed session", () => {
    const prompt = buildLegacyPromptFromCanonicalRequest({
      request: buildRequest(),
      includeHistory: true,
    });

    expect(prompt).toContain("IDENTITY_BLOCK");
    expect(prompt).toContain("GUIDANCE_BLOCK");
    expect(prompt).toContain("INFORMATION_BLOCK");
    expect(prompt).toContain("TURN_SUMMARY_BLOCK");
  });

  test("drops unchanging blocks once the provider session is primed", () => {
    const prompt = buildLegacyPromptFromCanonicalRequest({
      request: buildRequest(),
      includeHistory: false,
    });

    // Already in the resumed transcript — re-sending them only burns tokens.
    expect(prompt).not.toContain("GUIDANCE_BLOCK");
    expect(prompt).not.toContain("TURN_SUMMARY_BLOCK");
    // Identity and the Information panel can change between turns.
    expect(prompt).toContain("IDENTITY_BLOCK");
    expect(prompt).toContain("INFORMATION_BLOCK");
  });

  test("declares exactly the blocks that never change turn-to-turn", () => {
    expect([...FIRST_TURN_ONLY_RETRIEVED_CONTEXT_SOURCE_IDS].sort()).toEqual(
      [
        STAVE_LATEST_TURN_SUMMARY_SOURCE_ID,
        STAVE_WORKSPACE_GUIDANCE_SOURCE_ID,
        "tars:mandate",
        "tars:portfolio",
      ].sort(),
    );
  });
});

test("inline image labels are never presented as local file references", () => {
  const request = buildCanonicalConversationRequest({
    providerId: "codex",
    history: [{
      id: "old-image", role: "user", providerId: "user", model: "user",
      content: "",
      parts: [{ type: "image_context", label: "image.png", mimeType: "image/png",
        dataUrl: "data:image/png;base64,b2xk" }],
    }],
    userInput: "Compare these images",
    imageContexts: [
      { label: "image.png", mimeType: "image/png", dataUrl: "data:image/png;base64,b25l" },
      { label: "image.png", mimeType: "image/png", dataUrl: "data:image/png;base64,dHdv" },
    ],
  });
  const prompt = buildLegacyPromptFromCanonicalRequest({ request, includeImageData: false });
  expect(prompt).toContain("display name only, not a filesystem path");
  expect(prompt.match(/The label is a display name, not a filesystem path/g)).toHaveLength(2);
  expect(prompt).toContain("Do not resolve it against the working directory");
  expect(prompt).toContain("if unavailable, report that instead of substituting a local file");
  expect(prompt).not.toContain("data:image/");
});

test("provider IPC forwards prior cursors and validates the bounds on resume history", () => {
  const request = buildCanonicalConversationRequest({
    providerId: "codex", history, userInput: "Continue.", nativeSessionId: "thread-b",
    syncedThroughMessageId: "assistant-1", syncedThroughMessageIdBySession: { "thread-a": "user-1" },
    historyPrefixLength: 1, historyCappedCursorIds: ["user-1"],
  });
  const ipcInput = { providerId: "codex", prompt: "Continue.", conversation: request, runtimeOptions: {} };
  expect(StreamTurnArgsSchema.parse(ipcInput).conversation?.resume).toEqual({
    nativeSessionId: "thread-b",
    syncedThroughMessageId: "assistant-1",
    syncedThroughMessageIdBySession: { "thread-a": "user-1" },
    historyPrefixLength: 1,
    historyCappedCursorIds: ["user-1"],
  });
  for (const invalid of [
    { syncedThroughMessageIdBySession: Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`thread-${index}`, "user-1"])) },
    { syncedThroughMessageIdBySession: { "thread-a": "" } },
    { historyPrefixLength: 73 },
    { historyCappedCursorIds: ["cursor-one", "cursor-two"] },
    { historyCappedCursorIds: Array.from({ length: 10 }, (_, index) => `cursor-${index}`) },
  ]) {
    expect(StreamTurnArgsSchema.safeParse({
      ...ipcInput, conversation: { ...request, resume: { ...request.resume, ...invalid } },
    }).success).toBe(false);
  }
});

test("Claude and Codex format a pinned Markdown context exactly once in the receiving turn", async () => {
  const prompt = "Use the saved report.";
  const contents = "# Pinned report revision";
  for (const providerId of ["claude-code", "codex"] as const) {
    const conversation = buildCanonicalConversationRequest({
      turnId: "pinned", taskId: "task", workspaceId: "workspace", providerId, model: "test-model", history: [],
      userInput: prompt, mode: "chat", fileContexts: [{ filePath: "report.md", language: "markdown", content: contents }],
    });
    const inputs = { providerId, prompt, conversation, activeResumeSessionId: null };
    const formatted = providerId === "codex"
      ? await prepareCodexImageAwareTurnInput({ ...inputs, cwd: ".", hasEmbeddedStaveLocalMcp: false, request: async () => {
        throw new Error("Markdown uses the text prompt without a native image request.");
      } })
      : buildProviderTurnPromptWithHistoryReplay(inputs);
    expect(formatted.prompt.split(contents)).toHaveLength(2);
  }
});
