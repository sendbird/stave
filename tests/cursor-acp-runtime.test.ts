import { describe, expect, test } from "bun:test";
import path from "node:path";
import {
  CURSOR_AGENT_CAPACITY_MESSAGE,
  CURSOR_AGENT_PING_TIMEOUT_MESSAGE,
  CURSOR_AGENT_STREAM_CLOSED_MESSAGE,
  isCursorAgentPingTimeout,
} from "../electron/providers/cursor/cursor-agent-transport";
import {
  streamCursorWithAcp,
} from "../electron/providers/cursor/cursor-acp-profile";
import { mapCursorAcpModelCatalog } from "../electron/providers/cursor/cursor-model-catalog";
import type {
  BridgeEvent,
  ProviderResponderResult,
} from "../electron/providers/types";
import type { CanonicalConversationRequest } from "../src/lib/providers/provider.types";

const fixturePath = path.join(
  import.meta.dir,
  "fixtures",
  "fake-cursor-acp-agent.ts",
);

function createTurnArgs(
  scenario: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    providerId: "cursor" as const,
    prompt: "Run the fixture",
    cwd: import.meta.dir,
    runtimeOptions: {
      model: "auto",
      cursorMode: "agent" as const,
      cursorBinaryPath: process.execPath,
    },
    acpArgsForTest: [fixturePath, scenario],
    ...overrides,
  };
}

function createImageConversation(): CanonicalConversationRequest {
  return {
    target: { providerId: "cursor", model: "auto" },
    mode: "chat",
    history: [],
    input: {
      role: "user",
      providerId: "user",
      content: "Inspect the image.",
      parts: [{ type: "text", text: "Inspect the image." }],
    },
    contextParts: [
      {
        type: "image_context",
        dataUrl: "data:image/png;base64,aW1hZ2U=",
        label: "clipboard.png",
        mimeType: "image/png",
      },
    ],
  };
}

function waitForEvent(
  start: (onEvent: (event: BridgeEvent) => void) => void,
  predicate: (event: BridgeEvent) => boolean,
) {
  return new Promise<BridgeEvent>((resolve) => {
    start((event) => {
      if (predicate(event)) {
        resolve(event);
      }
    });
  });
}

describe("Cursor ACP runtime", () => {
  test("maps parameterized catalogs to bare models plus advertised efforts", () => {
    expect(
      mapCursorAcpModelCatalog({
        configOptions: [
          {
            id: "model",
            name: "Model",
            type: "select",
            currentValue: "gpt-5.6-sol",
            options: [
              { value: "auto", name: "Auto" },
              { value: "gpt-5.6-sol", name: "gpt-5.6-sol" },
            ],
          },
          {
            id: "effort",
            name: "Effort",
            type: "select",
            currentValue: "medium",
            options: [
              { value: "low", name: "Low" },
              { value: "medium", name: "Medium" },
              { value: "high", name: "High" },
              { value: "xhigh", name: "X-High" },
            ],
          },
          {
            id: "fast",
            name: "Fast",
            type: "select",
            currentValue: "false",
            options: [
              { value: "true", name: "On" },
              { value: "false", name: "Off" },
            ],
          },
        ],
      }),
    ).toEqual([
      expect.objectContaining({
        model: "auto",
        displayName: "Auto",
        defaultEffort: "medium",
        supportedEfforts: ["low", "medium", "high", "xhigh"],
      }),
      expect.objectContaining({
        model: "gpt-5.6-sol",
        displayName: "GPT 5.6 Sol",
        isDefault: true,
        defaultEffort: "medium",
        supportedEfforts: ["low", "medium", "high", "xhigh"],
      }),
    ]);
  });

  test("maps reasoning_effort onto the catalog effort scale", () => {
    expect(
      mapCursorAcpModelCatalog({
        configOptions: [
          {
            id: "model",
            name: "Model",
            type: "select",
            currentValue: "grok-4.7",
            options: [
              { value: "auto-smart", name: "Auto" },
              { value: "grok-4.7", name: "Grok 4.7" },
            ],
          },
          {
            id: "reasoning_effort",
            name: "Effort",
            type: "select",
            currentValue: "high",
            options: [
              { value: "low", name: "Low" },
              { value: "high", name: "High" },
              { value: "xhigh", name: "Extra High" },
            ],
          },
        ],
      }),
    ).toEqual([
      expect.objectContaining({
        model: "auto-smart",
        defaultEffort: "high",
        supportedEfforts: ["low", "high", "xhigh"],
      }),
      expect.objectContaining({
        model: "grok-4.7",
        isDefault: true,
        defaultEffort: "high",
        supportedEfforts: ["low", "high", "xhigh"],
      }),
    ]);
  });

  test("maps only model values accepted by the ACP session", () => {
    expect(
      mapCursorAcpModelCatalog({
        configOptions: [
          {
            id: "model",
            name: "Model",
            type: "select",
            currentValue: "auto-smart[optimize_for=balanced]",
            options: [
              {
                value: "auto-smart[optimize_for=balanced]",
                name: "Auto Balance",
              },
              {
                value: "gpt-5.6-sol[context=272k,reasoning=high,fast=true]",
                name: "gpt-5.6-sol",
              },
            ],
          },
        ],
      }),
    ).toEqual([
      expect.objectContaining({
        model: "auto-smart[optimize_for=balanced]",
        displayName: "Auto Balance",
        isDefault: true,
      }),
      expect.objectContaining({
        model: "gpt-5.6-sol[context=272k,reasoning=high,fast=true]",
        displayName: "GPT 5.6 Sol · 272K · High · Fast",
        defaultEffort: "high",
      }),
    ]);
  });

  test("keeps the advertised Cursor catalog order", () => {
    expect(
      mapCursorAcpModelCatalog({
        configOptions: [
          {
            id: "model",
            name: "Model",
            type: "select",
            currentValue: "auto-smart[optimize_for=balanced]",
            options: [
              {
                value: "auto-smart[optimize_for=balanced]",
                name: "Auto Balance",
              },
              { value: "grok-4.6", name: "grok-4.6" },
              { value: "composer-2.5", name: "composer-2.5" },
              { value: "claude-fable-5", name: "claude-fable-5" },
              { value: "gpt-5.6-sol", name: "gpt-5.6-sol" },
              { value: "claude-opus-5", name: "claude-opus-5" },
            ],
          },
        ],
      }).map((entry) => entry.model),
    ).toEqual([
      "auto-smart[optimize_for=balanced]",
      "grok-4.6",
      "composer-2.5",
      "claude-fable-5",
      "gpt-5.6-sol",
      "claude-opus-5",
    ]);
  });

  test("maps stable ACP updates and Cursor notifications", async () => {
    const events = await streamCursorWithAcp(createTurnArgs("standard"));

    expect(events).toContainEqual({
      type: "provider_session",
      providerId: "cursor",
      nativeSessionId: "cursor-fixture-session",
    });
    expect(events).toContainEqual({
      type: "model_resolved",
      resolvedProviderId: "cursor",
      resolvedModel: "auto",
    });
    expect(events).toContainEqual({
      type: "text",
      text: "Fixture response",
      segmentId: "message-1",
    });
    expect(events.some((event) => event.type === "thinking")).toBe(true);
    expect(
      events.some(
        (event) => event.type === "tool" && event.toolUseId === "tool-1",
      ),
    ).toBe(true);
    expect(events).toContainEqual({
      type: "diff",
      filePath: "/tmp/fixture.txt",
      oldContent: "before",
      newContent: "after",
      status: "accepted",
    });
    expect(
      events.some(
        (event) => event.type === "tool" && event.toolName === "TodoWrite",
      ),
    ).toBe(true);
    expect(events).toContainEqual({
      type: "subagent_progress",
      toolUseId: "task-1",
      content: "Explored fixture",
      agentId: "agent-1",
    });
    expect(events).toContainEqual({
      type: "usage",
      inputTokens: 34,
      outputTokens: 21,
      thoughtTokens: 7,
      cacheReadTokens: 13,
      cacheCreationTokens: 5,
      turnRequest: { nativeSession: "new", replayedHistoryChars: 0, omittedHistoryMessages: 0 },
    });
    expect(events).toContainEqual({
      type: "context_usage",
      usedTokens: 233,
      sizeTokens: 2048,
      costAmount: 0.003,
      costCurrency: "USD",
    });
    expect(events.filter((event) => event.type === "done")).toHaveLength(1);
  });

  test("sends image attachments as native ACP prompt blocks", async () => {
    const events = await streamCursorWithAcp(
      createTurnArgs("image", {
        conversation: createImageConversation(),
      }),
    );

    expect(events).toContainEqual({
      type: "text",
      text: "Cursor received image",
      segmentId: "image-message-1",
    });
  });

  test("keeps image data in text when the ACP agent lacks image support", async () => {
    const events = await streamCursorWithAcp(
      createTurnArgs("image-unsupported", {
        conversation: createImageConversation(),
      }),
    );

    expect(events).toContainEqual({
      type: "text",
      text: "Cursor received image fallback",
      segmentId: "image-fallback-message-1",
    });
  });

  test("keeps only unsupported image formats in the text fallback", async () => {
    const conversation = createImageConversation();
    const events = await streamCursorWithAcp(
      createTurnArgs("image-mixed", {
        conversation: {
          ...conversation,
          contextParts: [
            ...conversation.contextParts,
            {
              type: "image_context",
              dataUrl: "data:image/svg+xml;base64,PHN2Zy8+",
              label: "diagram.svg",
              mimeType: "image/svg+xml",
            },
          ],
        },
      }),
    );

    expect(events).toContainEqual({
      type: "text",
      text: "Cursor received mixed images",
      segmentId: "mixed-image-message-1",
    });
  });

  test("selects allow-once for an approved permission", async () => {
    let responder:
      | ((args: {
          requestId: string;
          approved: boolean;
          reason?: string;
        }) => ProviderResponderResult)
      | undefined;
    let turn!: Promise<BridgeEvent[]>;
    const before = Date.now();
    const approval = await waitForEvent(
      (onEvent) => {
        turn = streamCursorWithAcp({
          ...createTurnArgs("permission"),
          onEvent,
          registerApprovalResponder: (next) => {
            responder = next;
          },
        });
      },
      (event) => event.type === "approval",
    );
    const after = Date.now();
    expect(approval.type).toBe("approval");
    if (approval.type !== "approval") {
      throw new Error("Expected an approval event.");
    }
    // The ACP runtime's decision timer (45 minutes by default) is the
    // request's deadline.
    const deadline = Date.parse(approval.expiresAt ?? "");
    expect(deadline).toBeGreaterThanOrEqual(before + 45 * 60_000);
    expect(deadline).toBeLessThanOrEqual(after + 45 * 60_000);
    expect(
      responder?.({ requestId: approval.requestId, approved: true }),
    ).toEqual({ ok: true });
    const events = await turn;
    expect(
      events.some(
        (event) =>
          event.type === "text" &&
          event.text.includes('"optionId":"allow-once"'),
      ),
    ).toBe(true);
  });

  test("selects allow-always only when the caller asks for the always scope", async () => {
    let responder:
      | ((args: {
          requestId: string;
          approved: boolean;
          reason?: string;
          scope?: "once" | "always";
        }) => ProviderResponderResult)
      | undefined;
    let turn!: Promise<BridgeEvent[]>;
    const approval = await waitForEvent(
      (onEvent) => {
        turn = streamCursorWithAcp({
          ...createTurnArgs("permission"),
          onEvent,
          registerApprovalResponder: (next) => {
            responder = next;
          },
        });
      },
      (event) => event.type === "approval",
    );
    if (approval.type !== "approval") {
      throw new Error("Expected an approval event.");
    }
    // The card can only offer the button when the runtime advertised the option.
    expect(approval.supportsAllowAlways).toBe(true);
    // Cursor keeps that rule itself, so Stave records no trusted entry for it.
    expect(approval.trustedToolEntry).toBeUndefined();
    // Two independent changes meet in this one handler: the canonical tool name
    // comes from the ACP tool-naming split, `supportsAllowAlways` from the
    // approval-scope work. Assert them on the same event so a future merge
    // cannot keep one and quietly drop the other.
    expect(approval.toolName).toBe("Bash");
    expect(approval.description).toBe("Run fixture");
    expect(approval.input).toContain("fixture");
    expect(
      responder?.({
        requestId: approval.requestId,
        approved: true,
        scope: "always",
      }),
    ).toEqual({ ok: true });
    const events = await turn;
    expect(
      events.some(
        (event) =>
          event.type === "text" &&
          event.text.includes('"optionId":"allow-always"'),
      ),
    ).toBe(true);
  });

  test("auto-approves read-safe Stave Local MCP tools", async () => {
    const events = await streamCursorWithAcp(
      createTurnArgs("stave-mcp-permission"),
    );
    expect(events.some((event) => event.type === "approval")).toBe(false);
    expect(
      events.some(
        (event) =>
          event.type === "text" &&
          event.text.includes('"optionId":"allow-once"'),
      ),
    ).toBe(true);
  });

  test("submits stable option ids for Cursor questions", async () => {
    let responder:
      | ((args: {
          requestId: string;
          answers?: Record<string, string>;
          denied?: boolean;
        }) => ProviderResponderResult)
      | undefined;
    let turn!: Promise<BridgeEvent[]>;
    const questionEvent = await waitForEvent(
      (onEvent) => {
        turn = streamCursorWithAcp({
          ...createTurnArgs("question"),
          onEvent,
          registerUserInputResponder: (next) => {
            responder = next;
          },
        });
      },
      (event) => event.type === "user_input",
    );
    expect(questionEvent.type).toBe("user_input");
    if (questionEvent.type !== "user_input") {
      throw new Error("Expected a user-input event.");
    }
    expect(questionEvent.questions[0]?.options[0]).toMatchObject({
      label: "Agent",
      value: "agent",
    });
    expect(
      responder?.({
        requestId: questionEvent.requestId,
        answers: { mode: "plan" },
      }),
    ).toEqual({ ok: true });
    const events = await turn;
    expect(
      events.some(
        (event) =>
          event.type === "text" &&
          event.text.includes('"selectedOptionIds":["plan"]'),
      ),
    ).toBe(true);
  });

  test("accepts a proposed plan without asking, since Stave has no plan review", async () => {
    const events = await streamCursorWithAcp(createTurnArgs("plan"));
    expect(
      events.some((event) => event.type === "approval"),
    ).toBe(false);
    expect(
      events.some(
        (event) =>
          event.type === "text" &&
          event.text.includes('"outcome":"accepted"'),
      ),
    ).toBe(true);
    expect(events.some((event) => event.type === "done")).toBe(true);
  });

  /*
    Registration used to happen after the event was announced, and announcement
    is synchronous all the way to the listener. Answering from inside that call
    therefore reached the responder before the request existed and came back as
    `unknown-request`, which then hung the turn until the decision timer fired.
    These cover each request kind that blocks a turn.
  */
  test("answers a permission decided inside the announcing call", async () => {
    let responder:
      | ((args: {
          requestId: string;
          approved: boolean;
        }) => ProviderResponderResult)
      | undefined;
    let decision: ProviderResponderResult | undefined;
    const events = await streamCursorWithAcp({
      ...createTurnArgs("permission"),
      onEvent: (event) => {
        if (event.type !== "approval" || decision) {
          return;
        }
        decision = responder?.({
          requestId: event.requestId,
          approved: true,
        });
      },
      registerApprovalResponder: (next) => {
        responder = next;
      },
    });
    expect(decision).toEqual({ ok: true });
    expect(
      events.some(
        (event) =>
          event.type === "text" &&
          event.text.includes('"optionId":"allow-once"'),
      ),
    ).toBe(true);
  });

  test("answers a question decided inside the announcing call", async () => {
    let responder:
      | ((args: {
          requestId: string;
          answers?: Record<string, string>;
        }) => ProviderResponderResult)
      | undefined;
    let decision: ProviderResponderResult | undefined;
    const events = await streamCursorWithAcp({
      ...createTurnArgs("question"),
      onEvent: (event) => {
        if (event.type !== "user_input" || decision) {
          return;
        }
        decision = responder?.({
          requestId: event.requestId,
          answers: { [event.questions[0]?.id ?? "q"]: "plan" },
        });
      },
      registerUserInputResponder: (next) => {
        responder = next;
      },
    });
    expect(decision).toEqual({ ok: true });
    expect(
      events.some(
        (event) =>
          event.type === "text" && event.text.includes("selectedOptionIds"),
      ),
    ).toBe(true);
  });

  test("loads a persisted session id", async () => {
    const events = await streamCursorWithAcp(
      createTurnArgs("standard", {
        runtimeOptions: {
          model: "fixture-model",
          cursorMode: "ask",
          cursorBinaryPath: process.execPath,
          cursorResumeSessionId: "saved-session",
        },
      }),
    );
    expect(events).toContainEqual({
      type: "provider_session",
      providerId: "cursor",
      nativeSessionId: "saved-session",
    });
    expect(events).toContainEqual({
      type: "model_resolved",
      resolvedProviderId: "cursor",
      resolvedModel: "fixture-model",
    });
    // The turn's usage records that the stored session was resumed.
    expect(events.find((event) => event.type === "usage")).toMatchObject({
      turnRequest: { nativeSession: "resumed", replayedHistoryChars: 0, omittedHistoryMessages: 0 },
    });
  });

  test("records a new session and the history it re-sent when the stored session cannot be resumed", async () => {
    const history: CanonicalConversationRequest["history"] = Array.from({ length: 40 }, (_, index) => {
      const text = `message ${index} ${"x".repeat(900)}`;
      return {
        role: index % 2 ? "assistant" : "user",
        providerId: index % 2 ? "claude-code" : "user",
        messageId: `message-${index}`,
        content: text,
        parts: [{ type: "text", text }],
      };
    });
    const events = await streamCursorWithAcp(
      createTurnArgs("echo-session-resume-failure", {
        runtimeOptions: {
          model: "auto",
          cursorMode: "agent",
          cursorBinaryPath: process.execPath,
          cursorResumeSessionId: "missing-session",
        },
        conversation: {
          target: { providerId: "cursor", model: "auto" },
          mode: "chat",
          history,
          resume: { nativeSessionId: "missing-session", syncedThroughMessageId: "message-39" },
          contextParts: [],
          input: { role: "user", providerId: "user", content: "Continue.", parts: [{ type: "text", text: "Continue." }] },
        } satisfies CanonicalConversationRequest,
      }),
    );
    const echoed = events
      .filter((event) => event.type === "text")
      .map((event) => event.text)
      .join("");
    const sentPrompt = (JSON.parse(echoed.slice("echo-session:".length)) as { prompt: string }).prompt;
    const block = sentPrompt.split("[Task Shared Context]\n\n")[1]!.split("\n\n[Current User Input]")[0]!;
    const usage = events.find((event) => event.type === "usage");
    expect(usage).toMatchObject({
      turnRequest: { nativeSession: "new", replayedHistoryChars: block.length },
    });
    if (usage?.type !== "usage") throw new Error("Expected usage.");
    expect(usage.turnRequest!.omittedHistoryMessages).toBeGreaterThan(0);
  });

  test("does not attach session/load history replay to the follow-up turn", async () => {
    const events = await streamCursorWithAcp(
      createTurnArgs("standard", {
        runtimeOptions: {
          model: "auto",
          cursorMode: "agent",
          cursorBinaryPath: process.execPath,
          cursorResumeSessionId: "saved-session",
        },
      }),
    );

    expect(
      events.some(
        (event) =>
          (event.type === "text" && event.text === "Previous turn response") ||
          (event.type === "thinking" && event.text === "Previous thinking") ||
          (event.type === "tool" && event.toolUseId === "previous-tool-1") ||
          (event.type === "subagent_progress" &&
            event.toolUseId === "previous-task-1"),
      ),
    ).toBe(false);
    expect(events).toContainEqual({
      type: "text",
      text: "Fixture response",
      segmentId: "message-1",
    });
    const firstText = events.find((event) => event.type === "text");
    expect(firstText).toMatchObject({
      type: "text",
      text: "Fixture response",
    });
  });

  test("applies a stored bracketed model as bare id plus effort and fast options", async () => {
    const events = await streamCursorWithAcp(
      createTurnArgs("parameterized", {
        runtimeOptions: {
          model: "gpt-5.6-sol[context=272k,reasoning=high,fast=true]",
          cursorEffort: "high",
          cursorFastMode: true,
          cursorMode: "agent",
          cursorBinaryPath: process.execPath,
        },
      }),
    );

    expect(events).toContainEqual({
      type: "model_resolved",
      resolvedProviderId: "cursor",
      resolvedModel: "gpt-5.6-sol",
    });
    const text = events.find((event) => event.type === "text");
    expect(text).toMatchObject({
      type: "text",
      segmentId: "parameterized-message-1",
    });
    if (text?.type !== "text") {
      throw new Error("Expected parameterized fixture text.");
    }
    const payload = JSON.parse(text.text.replace(/^parameterized:/, "")) as {
      initializeMeta: { parameterizedModelPicker?: boolean };
      applied: { configId: string; value: string }[];
      current: Record<string, string>;
    };
    expect(payload.initializeMeta).toEqual({
      parameterizedModelPicker: true,
    });
    expect(payload.applied).toEqual([
      { configId: "model", value: "gpt-5.6-sol" },
      { configId: "effort", value: "high" },
      { configId: "fast", value: "true" },
    ]);
    expect(payload.current).toEqual({
      model: "gpt-5.6-sol",
      effort: "high",
      fast: "true",
    });
  });

  test("ends the turn when Cursor Agent reports a PING timeout on stderr", async () => {
    const events = await streamCursorWithAcp(createTurnArgs("ping-timeout"));
    const error = events.find((event) => event.type === "error");
    expect(error).toMatchObject({
      type: "error",
      recoverable: true,
    });
    if (error?.type !== "error") {
      throw new Error("Expected a PING timeout error event.");
    }
    expect(error.message).toContain(CURSOR_AGENT_PING_TIMEOUT_MESSAGE);
    expect(error.message).not.toContain("agent login");
    expect(events.filter((event) => event.type === "done")).toEqual([
      { type: "done", stop_reason: "runtime_failure" },
    ]);
  });

  test("recognizes Cursor Agent keepalive failures", () => {
    expect(
      isCursorAgentPingTimeout("RetriableError: [unavailable] PING timed out"),
    ).toBe(true);
    expect(isCursorAgentPingTimeout("ACP process closed by Stave.")).toBe(
      false,
    );
  });

  test("continues the same session when Cursor writes a PING timeout as assistant text", async () => {
    const events = await streamCursorWithAcp(createTurnArgs("text-ping-timeout"));
    const error = events.find((event) => event.type === "error");
    expect(error).toMatchObject({
      type: "error",
      recoverable: true,
    });
    if (error?.type !== "error") {
      throw new Error("Expected a PING timeout error event.");
    }
    expect(error.message).toContain(CURSOR_AGENT_PING_TIMEOUT_MESSAGE);
    expect(error.message).not.toContain("agent login");
    expect(
      events.some(
        (event) =>
          event.type === "text" && event.text.includes("Wrote the first file."),
      ),
    ).toBe(true);
    expect(
      events.some(
        (event) =>
          event.type === "text" && event.text.includes("RetriableError"),
      ),
    ).toBe(false);
    expect(
      events.some(
        (event) =>
          event.type === "text" && event.text.includes("continued after the drop"),
      ),
    ).toBe(true);
    expect(events.filter((event) => event.type === "done")).toEqual([
      { type: "done", stop_reason: "end_turn" },
    ]);
    // The reported usage belongs to the continuation, not the measured request.
    const usage = events.find((event) => event.type === "usage");
    expect(usage).toBeDefined();
    expect(usage).not.toHaveProperty("turnRequest");
  });

  test("continues the same session after an NGHTTP2 stream close in assistant text", async () => {
    const events = await streamCursorWithAcp(createTurnArgs("text-nghttp2"));
    const error = events.find((event) => event.type === "error");
    if (error?.type !== "error") {
      throw new Error("Expected an NGHTTP2 error event.");
    }
    expect(error.message).toContain(CURSOR_AGENT_STREAM_CLOSED_MESSAGE);
    expect(
      events.some(
        (event) =>
          event.type === "text" && event.text.includes("RetriableError"),
      ),
    ).toBe(false);
    expect(
      events.some(
        (event) =>
          event.type === "text" &&
          event.text.includes("continued after the stream closed"),
      ),
    ).toBe(true);
    expect(events.filter((event) => event.type === "done")).toEqual([
      { type: "done", stop_reason: "end_turn" },
    ]);
  });

  test("ends a capacity drop as a failed turn without auto-retry", async () => {
    const events = await streamCursorWithAcp(createTurnArgs("text-capacity"));
    const error = events.find((event) => event.type === "error");
    if (error?.type !== "error") {
      throw new Error("Expected a capacity error event.");
    }
    expect(error.message).toContain(CURSOR_AGENT_CAPACITY_MESSAGE);
    expect(error.message).not.toContain("agent login");
    expect(events.filter((event) => event.type === "done")).toEqual([
      { type: "done", stop_reason: "runtime_failure" },
    ]);
  });

  test("does not treat a PING mention in ordinary prose as a transport drop", async () => {
    const events = await streamCursorWithAcp(createTurnArgs("text-mention-only"));
    expect(events.filter((event) => event.type === "error")).toEqual([]);
    expect(
      events.some(
        (event) =>
          event.type === "text" &&
          event.text.includes("Continue the investigation."),
      ),
    ).toBe(true);
    expect(events.filter((event) => event.type === "done")).toEqual([
      { type: "done", stop_reason: "end_turn" },
    ]);
  });

  test("cancels the ACP prompt and emits one user-abort terminal", async () => {
    let abort: (() => void) | undefined;
    const turn = streamCursorWithAcp({
      ...createTurnArgs("cancel"),
      registerAbort: (next) => {
        abort = next;
      },
    });
    await Bun.sleep(30);
    abort?.();
    const events = await turn;
    expect(events.filter((event) => event.type === "done")).toEqual([
      { type: "done", stop_reason: "user_abort" },
    ]);
  });
});
