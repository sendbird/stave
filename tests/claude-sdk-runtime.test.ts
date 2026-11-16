import { REPLY_LANGUAGE_RULE } from "../src/lib/supervision/reply-language";
import { consumeClaudeReadOnlyPromptStream } from "../electron/providers/claude-read-only-prompt-stream";
import { describe, expect, setSystemTime, test } from "bun:test";
import path from "node:path";
import type { PreToolUseHookInput, SubagentStartHookInput } from "@anthropic-ai/claude-agent-sdk";
import {
  buildClaudeApprovalPermissionResult,
  buildClaudeApprovalTimeoutBridgeEvent,
  buildClaudeQueryOptions,
  buildClaudeReadOnlyPromptOptions,
  CLAUDE_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS,
  claudeAskUserQuestionPreToolUseHook,
  claudeWebFetchAuthWallPostToolUseHook,
  claudeWebFetchAuthWallBrowserAttachedPostToolUseHook,
  ClaudeToolDecisionTimeoutError,
  resolveClaudeForegroundSubagentInput,
  resolveClaudeAgentProgressSummaries,
  resolveClaudeApprovalDecisionTimeoutMs,
  resolveClaudeMcpOauthLoginResult,
  resolveClaudePermissionModeDecision,
  buildClaudeSystemPrompt,
  buildClaudeUserInputPermissionResult,
  extractClaudeRequestedSkillSlug,
  mapClaudeMessageToEvents,
  parseClaudeQuestionList,
  recoverClaudeStreamBeforeInitialTurnWork,
  resolveClaudeStreamTerminalStopReason,
  resolveClaudeTurnStopReason,
  resolveClaudeDisallowedTools,
  shouldAutoAcceptClaudeElicitation,
  shouldAutoAllowClaudeTool,
  isReadOnlyMcpLeafToolName,
  shouldRedirectClaudePreloadedSkillToolUse,
  shouldKeepClaudeReadOnlyPrompt,
  describeClaudeAutoModeFallback,
  resolveClaudeAutoModeAvailability,
  buildClaudeSubagentProgressEvent,
  SubagentProgressTracker,
  waitForClaudeToolDecision,
} from "../electron/providers/claude-sdk-runtime";
import {
  CLAUDE_STAVE_LENS_INSTRUCTIONS,
  CLAUDE_STAVE_NATIVE_BROWSER_INSTRUCTIONS,
} from "../electron/providers/claude-browser-instructions";
import { RESERVED_ENV_VAR_NAMES } from "../src/lib/secrets/secrets";
import { WORKSPACE_SCRATCH_INSTRUCTION } from "../src/lib/workspace-scratch";
import { createClaudeSubagentPreToolUseHook } from "../electron/providers/claude-subagent-hooks";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { BridgeEvent } from "../electron/providers/types";
import { replayProviderEventsToTaskState } from "../src/lib/session/provider-event-replay";
import type { NormalizedProviderEvent } from "../src/lib/providers/provider.types";
import type { ChatMessage, ToolUsePart } from "../src/types/chat";

const workspaceRoot = "/workspace/stave";

describe("Claude MCP OAuth", () => {
  test("normalizes the Claude SDK control response", () => {
    expect(
      resolveClaudeMcpOauthLoginResult({
        authUrl: " https://auth.example.test/start ",
        requiresUserAction: true,
        callbackExpected: true,
      }),
    ).toEqual({
      authorizationUrl: "https://auth.example.test/start",
      requiresUserAction: true,
      callbackExpected: true,
    });
  });

  test("accepts the alternate authorization URL field safely", () => {
    expect(
      resolveClaudeMcpOauthLoginResult({
        authorizationUrl: "https://auth.example.test/alternate",
      }),
    ).toEqual({
      authorizationUrl: "https://auth.example.test/alternate",
      requiresUserAction: false,
      callbackExpected: false,
    });
    expect(resolveClaudeMcpOauthLoginResult(null)).toEqual({
      requiresUserAction: false,
      callbackExpected: false,
    });
  });
});

describe("mapClaudeMessageToEvents", () => {
  test("labels an exhausted extra-usage credit budget as credits, not a rate limit", () => {
    // `rateLimitType: "overage"` is the paid credit budget, which keeps
    // reporting 100% after the 5-hour and weekly windows have reset.
    const events = mapClaudeMessageToEvents({
      message: {
        type: "rate_limit_event",
        rate_limit_info: {
          status: "allowed_warning",
          rateLimitType: "overage",
          utilization: 1,
          resetsAt: 1_700_000_000,
        },
        uuid: "msg-rl-1",
        session_id: "session-1",
      } as never,
      claudeDebugStream: false,
    });
    expect(events).toEqual([
      {
        type: "system",
        content:
          "Approaching your extra usage credit limit (100% used). Consider pacing requests.",
      },
    ]);
  });
  test("names the limiting subscription window in rate limit warnings", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "rate_limit_event",
        rate_limit_info: {
          status: "allowed_warning",
          rateLimitType: "seven_day",
          utilization: 0.85,
        },
        uuid: "msg-rl-2",
        session_id: "session-1",
      } as never,
      claudeDebugStream: false,
    });
    expect(events).toEqual([
      {
        type: "system",
        content:
          "Approaching weekly limit (85% used). Consider pacing requests.",
      },
    ]);
  });
  test("reports exhausted credits alongside a warning on a subscription window", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "rate_limit_event",
        rate_limit_info: {
          status: "allowed_warning",
          rateLimitType: "five_hour",
          utilization: 0.92,
          overageDisabledReason: "out_of_credits",
        },
        uuid: "msg-rl-3",
        session_id: "session-1",
      } as never,
      claudeDebugStream: false,
    });
    expect(events).toEqual([
      {
        type: "system",
        content:
          "Approaching 5-hour limit (92% used). Consider pacing requests. Extra usage credits are exhausted.",
      },
    ]);
  });
  test("notes when paid extra usage is already covering the overflow", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "rate_limit_event",
        rate_limit_info: {
          status: "allowed_warning",
          rateLimitType: "five_hour",
          utilization: 1.2,
          isUsingOverage: true,
        },
        uuid: "msg-rl-4",
        session_id: "session-1",
      } as never,
      claudeDebugStream: false,
    });
    expect(events).toEqual([
      {
        type: "system",
        content:
          "Approaching 5-hour limit (120% used). Consider pacing requests. Extra usage credits are covering the overflow.",
      },
    ]);
  });
  test("prefers the overage reset instant when the credit budget is what rejected the turn", () => {
    const overageResetsAt = Math.floor(Date.now() / 1000) + 5 * 86_400;
    const events = mapClaudeMessageToEvents({
      message: {
        type: "rate_limit_event",
        rate_limit_info: {
          status: "rejected",
          rateLimitType: "overage",
          resetsAt: Math.floor(Date.now() / 1000) + 600,
          overageResetsAt,
          overageDisabledReason: "out_of_credits",
        },
        uuid: "msg-rl-5",
        session_id: "session-1",
      } as never,
      claudeDebugStream: false,
    });
    expect(events).toEqual([
      {
        type: "error",
        message: `Extra usage credits are exhausted. Resets at ${new Date(
          overageResetsAt * 1000,
        ).toLocaleString()}.`,
        recoverable: true,
      },
    ]);
  });
  for (const hour of [12, 23]) {
    test(`keeps generic rate limit wording with a ${hour === 12 ? "same-day" : "next-day"} reset`, () => {
      setSystemTime(new Date(2026, 10, 11, hour, 55, 0));
      try {
        const resetsAt = Math.floor(Date.now() / 1000) + 600;
        const events = mapClaudeMessageToEvents({
          message: {
            type: "rate_limit_event",
            rate_limit_info: { status: "rejected", resetsAt },
            uuid: "msg-rl-6",
            session_id: "session-1",
          } as never,
          claudeDebugStream: false,
        });
        const reset = new Date(resetsAt * 1000);
        const expectedReset = hour === 12
          ? reset.toLocaleTimeString()
          : reset.toLocaleString();
        expect(events).toEqual([
          {
            type: "error",
            message: `Rate limit reached. Resets at ${expectedReset}.`,
            recoverable: true,
          },
        ]);
      } finally {
        setSystemTime();
      }
    });
  }
  test("ignores rate limit events that only report the allowed state", () => {
    expect(
      mapClaudeMessageToEvents({
        message: {
          type: "rate_limit_event",
          rate_limit_info: { status: "allowed", utilization: 0.1 },
          uuid: "msg-rl-7",
          session_id: "session-1",
        } as never,
        claudeDebugStream: false,
      }),
    ).toEqual([]);
  });
  test("surfaces plugin installation outcomes from SDK system messages", () => {
    const base = { type: "system", subtype: "plugin_install", uuid: "00000000-0000-0000-0000-000000000001", session_id: "session-1", name: "project-tools" } as const;
    expect(mapClaudeMessageToEvents({ message: { ...base, status: "installed" }, claudeDebugStream: false })).toEqual([
      { type: "system", content: "Plugin installed: project-tools" },
    ]);
    expect(mapClaudeMessageToEvents({ message: { ...base, status: "failed", error: "Unavailable" }, claudeDebugStream: false })).toEqual([
      { type: "system", content: "Plugin install failed: project-tools — Unavailable" },
    ]);
    expect(mapClaudeMessageToEvents({ message: { ...base, status: "started" }, claudeDebugStream: false })).toEqual([]);
  });
  test("surfaces Claude init session ids as provider conversation metadata", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "system",
        subtype: "init",
        session_id: "session-1",
        uuid: "msg-init-1",
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([
      {
        type: "provider_session",
        providerId: "claude-code",
        nativeSessionId: "session-1",
      },
    ]);
  });

  test("does not persist provider browser connection status from init metadata", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "system",
        subtype: "init",
        session_id: "session-web-1",
        uuid: "msg-init-web-1",
        mcp_servers: [{ name: "claude-in-chrome", status: "connected" }],
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([
      {
        type: "provider_session",
        providerId: "claude-code",
        nativeSessionId: "session-web-1",
      },
    ]);
  });

  test("surfaces Claude assistant UUIDs as point-in-time turn metadata", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "assistant",
        uuid: "assistant-message-1",
        session_id: "session-1",
        message: {
          content: [{ type: "text", text: "Done." }],
        },
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([
      {
        type: "provider_turn",
        providerId: "claude-code",
        nativeSessionId: "session-1",
        nativeTurnId: "assistant-message-1",
      },
      { type: "text", text: "Done." },
    ]);
  });

  test("surfaces Claude local command output as assistant text", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "system",
        subtype: "local_command_output",
        content: "Current cost: $0.12",
        uuid: "msg-1",
        session_id: "session-1",
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([{ type: "text", text: "Current cost: $0.12" }]);
  });

  test("normalizes permission denials without exposing provider payloads", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "system",
        subtype: "permission_denied",
        uuid: "msg-denied-1",
        session_id: "session-1",
        tool_name: "Bash",
        message: "Credential access was denied.",
        decision_reason_type: "rule",
        decision_reason: "sandbox credential policy",
        raw_credentials: "must-not-surface",
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([
      {
        type: "permission_denial",
        toolName: "Bash",
        message: "Credential access was denied.",
        reasonType: "rule",
        reason: "sandbox credential policy",
      },
    ]);
    expect(JSON.stringify(events)).not.toContain("must-not-surface");
  });

  test("normalizes hook lifecycle without exposing hook output", () => {
    const base = {
      type: "system",
      uuid: "msg-hook-1",
      session_id: "session-1",
      hook_id: "hook-1",
      hook_name: "audit-hook",
      hook_event: "UserPromptSubmit",
      stdout: "sensitive hook output",
    } as const;

    const started = mapClaudeMessageToEvents({
      message: { ...base, subtype: "hook_started" } as never,
      claudeDebugStream: false,
    });
    const progress = mapClaudeMessageToEvents({
      message: { ...base, subtype: "hook_progress" } as never,
      claudeDebugStream: false,
    });
    const completed = mapClaudeMessageToEvents({
      message: {
        ...base,
        subtype: "hook_response",
        outcome: "success",
      } as never,
      claudeDebugStream: false,
    });

    expect(started).toEqual([
      {
        type: "hook_activity",
        hookId: "hook-1",
        hookName: "audit-hook",
        hookEvent: "UserPromptSubmit",
        status: "running",
      },
    ]);
    expect(progress).toEqual(started);
    expect(completed).toEqual([
      {
        ...started[0],
        status: "completed",
      },
    ]);
    expect(JSON.stringify([started, progress, completed])).not.toContain(
      "sensitive hook output",
    );
  });

  test("emits native message boundaries for top-level human conversation messages", () => {
    const assistantEvents = mapClaudeMessageToEvents({
      message: {
        type: "assistant",
        uuid: "assistant-message-1",
        parent_tool_use_id: null,
        message: { content: [{ type: "text", text: "Done." }] },
      } as never,
      claudeDebugStream: false,
    });
    const userEvents = mapClaudeMessageToEvents({
      message: {
        type: "user",
        uuid: "user-message-1",
        parent_tool_use_id: null,
        isSynthetic: false,
        origin: { kind: "human" },
        message: { content: "Continue." },
      } as never,
      claudeDebugStream: false,
    });

    expect(assistantEvents).toEqual([
      {
        type: "history_boundary",
        providerId: "claude-code",
        boundaryKind: "message",
        nativeId: "assistant-message-1",
        targetRole: "assistant",
      },
      { type: "text", text: "Done." },
    ]);
    expect(userEvents).toEqual([
      {
        type: "history_boundary",
        providerId: "claude-code",
        boundaryKind: "message",
        nativeId: "user-message-1",
        targetRole: "user",
      },
    ]);
  });

  test.each([
    {
      error: "authentication_failed",
      message:
        "Claude authentication failed. Run `claude auth login` and retry.",
    },
    {
      error: "billing_error",
      message:
        "Claude billing/subscription issue detected. Check plan/payment status and retry.",
    },
  ])(
    "normalizes Claude $error assistant failures as errors",
    ({ error, message }) => {
      const events = mapClaudeMessageToEvents({
        message: {
          type: "assistant",
          error,
          message: { content: [] },
        } as never,
        claudeDebugStream: false,
      });

      expect(events).toEqual([
        {
          type: "error",
          message,
          recoverable: true,
        },
      ]);
    },
  );

  test("normalizes an errored Claude result before its usage metadata", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "result",
        is_error: true,
        result: "Claude request failed",
        usage: {
          input_tokens: 10,
          output_tokens: 2,
        },
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([
      {
        type: "error",
        message: "Claude request failed",
        recoverable: true,
      },
      {
        type: "usage",
        inputTokens: 10,
        outputTokens: 2,
      },
    ]);
  });

  test("surfaces Claude task progress summaries as system events", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "system",
        subtype: "task_progress",
        summary: "Analyzing authentication module",
        uuid: "msg-progress-1",
        session_id: "session-1",
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([
      {
        type: "system",
        content: "Subagent progress: Analyzing authentication module",
      },
    ]);
  });

  test("threads parent_tool_use_id onto nested tool events", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "assistant",
        uuid: "assistant-nested-1",
        session_id: "session-1",
        parent_tool_use_id: "toolu_agent",
        message: {
          content: [
            {
              type: "tool_use",
              id: "toolu_child",
              name: "Read",
              input: { file_path: "/workspace/a.ts" },
            },
          ],
        },
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([
      {
        type: "provider_turn",
        providerId: "claude-code",
        nativeSessionId: "session-1",
        nativeTurnId: "assistant-nested-1",
      },
      {
        type: "tool",
        toolUseId: "toolu_child",
        toolName: "Read",
        input: JSON.stringify({ file_path: "/workspace/a.ts" }),
        state: "input-available",
        parentToolUseId: "toolu_agent",
      },
    ]);
  });

  test("omits parentToolUseId for top-level tool events", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "assistant",
        uuid: "assistant-top-1",
        session_id: "session-1",
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: "tool_use",
              id: "toolu_top",
              name: "Bash",
              input: { command: "ls" },
            },
          ],
        },
      } as never,
      claudeDebugStream: false,
    });

    const toolEvent = events.find((event) => event.type === "tool");
    expect(toolEvent).toBeDefined();
    expect(toolEvent).not.toHaveProperty("parentToolUseId");
    expect(toolEvent).not.toHaveProperty("agentId");
    expect(toolEvent).not.toHaveProperty("ownerAgentId");
  });

  test("stamps tool events with the owning agent the tracker already knows", () => {
    const tracker = new SubagentProgressTracker();
    tracker.processRawMessage({
      type: "hook_started",
      input: { agent_id: "agent-42", tool_use_id: "toolu_child" },
    });

    const events = mapClaudeMessageToEvents({
      message: {
        type: "assistant",
        uuid: "assistant-nested-2",
        session_id: "session-1",
        parent_tool_use_id: "toolu_agent",
        message: {
          content: [
            {
              type: "tool_use",
              id: "toolu_child",
              name: "Grep",
              input: { pattern: "todo" },
            },
            {
              type: "tool_use",
              id: "toolu_unknown",
              name: "Glob",
              input: { pattern: "*.ts" },
            },
          ],
        },
      } as never,
      claudeDebugStream: false,
      ownerAgentIdResolver: tracker,
    });

    const toolEvents = events.filter((event) => event.type === "tool");
    expect(toolEvents).toMatchObject([
      {
        toolUseId: "toolu_child",
        ownerAgentId: "agent-42",
        parentToolUseId: "toolu_agent",
      },
      { toolUseId: "toolu_unknown", parentToolUseId: "toolu_agent" },
    ]);
    // The hook id says which worker ran the call, never which worker it
    // spawned, so it must not land on agentId.
    expect(toolEvents[0]).not.toHaveProperty("agentId");
    expect(toolEvents[1]).not.toHaveProperty("ownerAgentId");
  });

  test("leaves agentId absent on an Agent spawn tool call", () => {
    const tracker = new SubagentProgressTracker();
    const events = mapClaudeMessageToEvents({
      message: {
        type: "assistant",
        uuid: "assistant-spawn-1",
        session_id: "session-1",
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: "tool_use",
              id: "toolu_agent",
              name: "Agent",
              input: { subagent_type: "general-purpose" },
            },
          ],
        },
      } as never,
      claudeDebugStream: false,
      ownerAgentIdResolver: tracker,
    });

    const toolEvent = events.find((event) => event.type === "tool");
    expect(toolEvent).toMatchObject({
      toolUseId: "toolu_agent",
      toolName: "Agent",
    });
    // The spawned worker's task_id does not exist yet; the reducer binds it
    // later from a task_progress carrying both ids.
    expect(toolEvent).not.toHaveProperty("agentId");
    expect(toolEvent).not.toHaveProperty("ownerAgentId");
  });

  test("surfaces compact_boundary as a system event", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "system",
        subtype: "compact_boundary",
        compact_metadata: { trigger: "manual", pre_tokens: 50000 },
        uuid: "msg-compact-1",
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([
      {
        type: "system",
        content: "Context compacted (manual).",
        compactBoundary: { trigger: "manual" },
      },
    ]);
  });

  test("surfaces compact_boundary with auto trigger", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "system",
        subtype: "compact_boundary",
        compact_metadata: { trigger: "auto", pre_tokens: 80000 },
        uuid: "msg-compact-2",
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([
      {
        type: "system",
        content: "Context compacted (auto).",
        compactBoundary: { trigger: "auto" },
      },
    ]);
  });

  test("surfaces compacting status as a system event", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "system",
        subtype: "status",
        status: "compacting",
        uuid: "msg-status-1",
        session_id: "session-1",
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([
      { type: "system", content: "Compacting conversation context\u2026" },
    ]);
  });

  test("ignores null status messages", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "system",
        subtype: "status",
        status: null,
        uuid: "msg-status-2",
        session_id: "session-1",
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([]);
  });

  test("surfaces tool_progress as a tool_progress event", () => {
    const events = mapClaudeMessageToEvents({
      message: {
        type: "tool_progress",
        tool_use_id: "tool-abc",
        tool_name: "Bash",
        parent_tool_use_id: null,
        elapsed_time_seconds: 15,
        uuid: "msg-tp-1",
        session_id: "session-1",
      } as never,
      claudeDebugStream: false,
    });

    expect(events).toEqual([
      {
        type: "tool_progress",
        toolUseId: "tool-abc",
        toolName: "Bash",
        elapsedSeconds: 15,
      },
    ]);
  });

});

describe("resolveClaudeTurnStopReason", () => {
  test.each(["authentication_failed", "billing_error"] as const)(
    "marks Claude %s assistant failures as runtime failures",
    (error) => {
      expect(
        resolveClaudeTurnStopReason({
          message: {
            type: "assistant",
            error,
            message: { content: [] },
          } as never,
        }),
      ).toBe("runtime_failure");
    },
  );

  test("uses runtime_failure for errored results without an SDK stop reason", () => {
    expect(
      resolveClaudeTurnStopReason({
        message: {
          type: "result",
          is_error: true,
        } as never,
      }),
    ).toBe("runtime_failure");
  });

  test("preserves an explicit SDK result stop reason", () => {
    expect(
      resolveClaudeTurnStopReason({
        message: {
          type: "result",
          is_error: true,
          stop_reason: "max_tokens",
        } as never,
      }),
    ).toBe("max_tokens");
  });
});

describe("resolveClaudeStreamTerminalStopReason", () => {
  test("preserves an abort when the SDK iterator closes without a result", () => {
    expect(
      resolveClaudeStreamTerminalStopReason({
        abortRequested: true,
        currentStopReason: undefined,
      }),
    ).toBe("user_abort");
  });

  test("keeps the SDK stop reason when the turn was not aborted", () => {
    expect(
      resolveClaudeStreamTerminalStopReason({
        abortRequested: false,
        currentStopReason: "max_tokens",
      }),
    ).toBe("max_tokens");
  });
});

describe("recoverClaudeStreamBeforeInitialTurnWork", () => {
  test("retries when the readiness query ends after init but before turn work", async () => {
    async function* initialStream() {
      yield { type: "system", subtype: "init", session_id: "cold-start" };
    }
    async function* recoveryStream() {
      yield { type: "assistant", message: { content: [] } };
      yield { type: "result", subtype: "success" };
    }

    let recoveryCount = 0;
    const messages: Array<{ type: string }> = [];
    for await (const message of recoverClaudeStreamBeforeInitialTurnWork({
      initialStream: initialStream() as AsyncIterable<SDKMessage>,
      createRecoveryStream: () => {
        recoveryCount += 1;
        return recoveryStream() as AsyncIterable<SDKMessage>;
      },
      isAbortRequested: () => false,
    })) {
      messages.push(message);
    }

    expect(recoveryCount).toBe(1);
    expect(messages.map((message) => message.type)).toEqual([
      "system",
      "assistant",
      "result",
    ]);
  });

  test("does not retry after the provider begins turn work", async () => {
    async function* initialStream() {
      yield { type: "system", subtype: "init", session_id: "started" };
      yield { type: "assistant", message: { content: [] } };
    }

    let recoveryCount = 0;
    for await (const _message of recoverClaudeStreamBeforeInitialTurnWork({
      initialStream: initialStream() as AsyncIterable<SDKMessage>,
      createRecoveryStream: () => {
        recoveryCount += 1;
        return initialStream() as AsyncIterable<SDKMessage>;
      },
      isAbortRequested: () => false,
    })) {
      // Consume the public stream boundary.
    }

    expect(recoveryCount).toBe(0);
  });

  test("does not retry a user-aborted startup", async () => {
    async function* initialStream() {
      yield { type: "system", subtype: "init", session_id: "aborted" };
    }

    let recoveryCount = 0;
    for await (const _message of recoverClaudeStreamBeforeInitialTurnWork({
      initialStream: initialStream() as AsyncIterable<SDKMessage>,
      createRecoveryStream: () => {
        recoveryCount += 1;
        return initialStream() as AsyncIterable<SDKMessage>;
      },
      isAbortRequested: () => true,
    })) {
      // Consume the public stream boundary.
    }

    expect(recoveryCount).toBe(0);
  });
});

describe("buildClaudeApprovalPermissionResult", () => {
  test("returns an allow payload with updated input for approved tools", () => {
    expect(
      buildClaudeApprovalPermissionResult({
        approved: true,
        normalizedInput: { skill: "keybindings-help" },
        denialMessage: "denied",
      }),
    ).toEqual({
      behavior: "allow",
      updatedInput: { skill: "keybindings-help" },
    });
  });

  test("returns a deny payload with a message for rejected tools", () => {
    expect(
      buildClaudeApprovalPermissionResult({
        approved: false,
        normalizedInput: { file_path: "/tmp/demo" },
        denialMessage: "User denied permission for Read.",
      }),
    ).toEqual({
      behavior: "deny",
      message: "User denied permission for Read.",
    });
  });
});

describe("buildClaudeUserInputPermissionResult", () => {
  test("returns an allow payload with merged answers for approved question responses", () => {
    expect(
      buildClaudeUserInputPermissionResult({
        normalizedInput: {
          questions: [
            {
              header: "Name",
              question: "Who?",
              options: [{ label: "A", description: "A" }],
            },
          ],
        },
        answers: { name: "Asty" },
      }),
    ).toEqual({
      behavior: "allow",
      updatedInput: {
        questions: [
          {
            header: "Name",
            question: "Who?",
            options: [{ label: "A", description: "A" }],
          },
        ],
        answers: { name: "Asty" },
      },
    });
  });

  test("returns a deny payload when the user declines to answer", () => {
    expect(
      buildClaudeUserInputPermissionResult({
        normalizedInput: { questions: [] },
        denied: true,
      }),
    ).toEqual({
      behavior: "deny",
      message: "User declined to answer questions.",
    });
  });
});

describe("activated skill tool redirection", () => {
  test("extracts the requested skill slug from skill tool input", () => {
    expect(
      extractClaudeRequestedSkillSlug({
        input: {
          command: "/stave-release patch",
        },
      }),
    ).toBe("stave-release");
  });

  test("extracts the requested skill slug from nested skill tool input", () => {
    expect(
      extractClaudeRequestedSkillSlug({
        input: {
          input: {
            name: "$reviewer",
          },
        },
      }),
    ).toBe("reviewer");
  });

  test("redirects Skill tool usage for already activated stave skills", () => {
    expect(
      shouldRedirectClaudePreloadedSkillToolUse({
        toolName: "Skill",
        input: {
          skill: "stave-release",
        },
        preloadedSkillSlugs: new Set(["stave-release"]),
      }),
    ).toBe("stave-release");
  });

  test("allows Skill tool usage when the requested skill was not preloaded by stave", () => {
    expect(
      shouldRedirectClaudePreloadedSkillToolUse({
        toolName: "Skill",
        input: {
          skill: "commit",
        },
        preloadedSkillSlugs: new Set(["stave-release"]),
      }),
    ).toBeNull();
  });
});

describe("Claude internal tool auto-allow", () => {
  test("auto-allows managed Stave workspace-information and automation MCP tools", () => {
    expect(
      shouldAutoAllowClaudeTool({
        toolName: "stave_replace_workspace_notes",
        permissionMode: "default",
      }),
    ).toBe(true);
    expect(
      shouldAutoAllowClaudeTool({
        toolName: "mcp__stave-local-mcp__stave_add_workspace_todo",
        permissionMode: "default",
      }),
    ).toBe(true);
    expect(
      shouldAutoAllowClaudeTool({
        toolName: "mcp__stave-local-mcp__stave_create_automation",
        permissionMode: "default",
      }),
    ).toBe(true);
    expect(
      shouldAutoAllowClaudeTool({
        toolName:
          "mcp__stave-local-mcp__stave_create_automation_information_resource",
        permissionMode: "default",
      }),
    ).toBe(true);
    expect(
      shouldAutoAllowClaudeTool({
        toolName: "mcp__stave-local-mcp__stave_run_automation_now",
        permissionMode: "default",
      }),
    ).toBe(false);
  });

  test("auto-allows mutating file tools in Claude auto mode", () => {
    expect(
      shouldAutoAllowClaudeTool({
        toolName: "Edit",
        permissionMode: "auto",
      }),
    ).toBe(true);
    expect(
      shouldAutoAllowClaudeTool({
        toolName: "Write",
        permissionMode: "auto",
      }),
    ).toBe(true);
  });

  test("auto allows Stave tools that act; Don't Ask allows only Stave tools that read", () => {
    const toolName = "mcp__stave-local-mcp__stave_lens_navigate";
    expect(shouldAutoAllowClaudeTool({ toolName, permissionMode: "auto" })).toBe(true);
    expect(shouldAutoAllowClaudeTool({ toolName, permissionMode: "dontAsk" })).toBe(false);
    expect(
      shouldAutoAllowClaudeTool({ toolName: "mcp__stave-local-mcp__stave_get_task", permissionMode: "dontAsk" }),
    ).toBe(true);
    expect(
      shouldAutoAllowClaudeTool({ toolName, permissionMode: "default" }),
    ).toBe(false);
  });

  test("auto-allows mutating file tools in Claude acceptEdits mode", () => {
    expect(
      shouldAutoAllowClaudeTool({
        toolName: "Edit",
        permissionMode: "acceptEdits",
      }),
    ).toBe(true);
  });

  test("does not auto-allow Bash in Claude auto mode", () => {
    expect(
      shouldAutoAllowClaudeTool({
        toolName: "Bash",
        permissionMode: "auto",
      }),
    ).toBe(false);
  });

  test("does not auto-allow ordinary tools", () => {
    expect(
      shouldAutoAllowClaudeTool({
        toolName: "Bash",
        permissionMode: "default",
      }),
    ).toBe(false);
  });

  test("keeps saved-account mutations behind approval outside auto modes", () => {
    for (const toolName of [
      "mcp__stave-local-mcp__stave_lens_create_saved_account",
      "mcp__stave-local-mcp__stave_lens_update_saved_account",
      "mcp__stave-local-mcp__stave_lens_delete_saved_account",
    ]) {
      expect(
        shouldAutoAllowClaudeTool({
          toolName,
          permissionMode: "default",
        }),
      ).toBe(false);
    }
  });
});

describe("shouldAutoAcceptClaudeElicitation", () => {
  const approvalShaped = { mode: "form" as const, fields: [] as unknown[] };
  const formShaped = {
    mode: "form" as const,
    fields: [{ key: "token", kind: "text" }],
  };

  test("accepts approval-shaped elicitations for unattended automations", () => {
    expect(
      shouldAutoAcceptClaudeElicitation({
        unattendedAutomation: true,
        elicitation: approvalShaped,
      }),
    ).toBe(true);
    expect(
      shouldAutoAcceptClaudeElicitation({
        unattendedAutomation: true,
        elicitation: { mode: "url", fields: [] },
      }),
    ).toBe(true);
  });

  test("never fabricates answers for a form elicitation", () => {
    expect(
      shouldAutoAcceptClaudeElicitation({
        unattendedAutomation: true,
        elicitation: formShaped,
      }),
    ).toBe(false);
  });

  test("keeps elicitations interactive for ordinary chat modes", () => {
    expect(
      shouldAutoAcceptClaudeElicitation({
        unattendedAutomation: false,
        elicitation: approvalShaped,
      }),
    ).toBe(false);
  });
});

describe("Claude permission mode decisions", () => {
  test("denies unapproved tools without prompting in dontAsk mode", () => {
    expect(
      resolveClaudePermissionModeDecision({
        permissionMode: "dontAsk",
        toolName: "Bash",
      }),
    ).toBe("deny");
  });

  test("auto-allows all tools in bypassPermissions mode", () => {
    expect(
      resolveClaudePermissionModeDecision({
        permissionMode: "bypassPermissions",
        toolName: "Bash",
      }),
    ).toBe("allow");
  });

  test("keeps AskUserQuestion interactive in non-prompting modes", () => {
    for (const permissionMode of ["bypassPermissions", "dontAsk"] as const) {
      expect(
        resolveClaudePermissionModeDecision({
          permissionMode,
          toolName: "AskUserQuestion",
        }),
      ).toBe("prompt");
    }
  });

  test("still prompts for read-only built-in tools in default and acceptEdits modes", () => {
    // In default mode the user explicitly asked to be consulted — Read should
    // still prompt there.
    expect(
      resolveClaudePermissionModeDecision({
        permissionMode: "default",
        toolName: "Read",
      }),
    ).toBe("prompt");
    // acceptEdits only relaxes *mutating* file approvals; this pins the
    // current behaviour so future relaxations are deliberate.
    expect(
      resolveClaudePermissionModeDecision({
        permissionMode: "acceptEdits",
        toolName: "Read",
      }),
    ).toBe("prompt");
  });

  test("auto mode allows the read-only built-ins when the CLI hands them over", () => {
    for (const toolName of [
      "Read",
      "Grep",
      "Glob",
      "LS",
      "NotebookRead",
      "WebFetch",
      "WebSearch",
      "BashOutput",
      "TodoRead",
    ]) {
      expect(
        resolveClaudePermissionModeDecision({ permissionMode: "auto", toolName }),
      ).toBe("allow");
      expect(
        shouldAutoAllowClaudeTool({ permissionMode: "auto", toolName }),
      ).toBe(true);
    }
  });

  test("auto mode keeps Bash and unknown tools on the prompt when the CLI hands them over", () => {
    for (const toolName of ["Bash", "Task", "mcp__github__create_issue"]) {
      expect(
        resolveClaudePermissionModeDecision({ permissionMode: "auto", toolName }),
      ).toBe("prompt");
    }
  });

  test("auto mode keeps the prompt for a read that must reach a person", () => {
    expect(
      resolveClaudePermissionModeDecision({
        permissionMode: "auto",
        toolName: "Read",
        keepReadOnlyPrompt: true,
      }),
    ).toBe("prompt");
  });

  test("auto mode allows TodoWrite because it does not mutate the filesystem", () => {
    // TodoWrite only mutates the in-session todo tracker.
    expect(
      resolveClaudePermissionModeDecision({
        permissionMode: "auto",
        toolName: "TodoWrite",
      }),
    ).toBe("allow");
  });
});

describe("isReadOnlyMcpLeafToolName", () => {
  test("classifies read-verb tool names as read-only", () => {
    for (const leaf of [
      "get_file_contents",
      "slack_search_public",
      "stave_lens_get_html",
      "stave_lens_screenshot",
      "list_issues",
      "searchJiraIssuesUsingJql",
    ]) {
      expect(isReadOnlyMcpLeafToolName(leaf)).toBe(true);
    }
  });

  test("treats write-verb tool names as not read-only", () => {
    for (const leaf of [
      "create_pull_request",
      "slack_send_message",
      "stave_lens_navigate",
      "stave_lens_fill_saved_account",
      "stave_lens_evaluate",
      "editJiraIssue",
      "merge_pull_request",
    ]) {
      expect(isReadOnlyMcpLeafToolName(leaf)).toBe(false);
    }
  });

  test("returns false when no read verb is present", () => {
    expect(isReadOnlyMcpLeafToolName("whatever")).toBe(false);
    expect(isReadOnlyMcpLeafToolName("")).toBe(false);
  });
});

describe("buildClaudeSystemPrompt", () => {
  test("returns string[] with cache boundary marker", () => {
    const parts = buildClaudeSystemPrompt({ cwd: workspaceRoot });
    expect(Array.isArray(parts)).toBe(true);
    expect(parts.length).toBe(3);
    // The second element must be the dynamic boundary sentinel.
    expect(parts[1]).toBe("__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__");
  });

  test("anchors relative paths to the active workspace root", () => {
    const parts = buildClaudeSystemPrompt({ cwd: workspaceRoot });
    const joined = parts.join("\n\n");
    expect(joined).toContain(`Current workspace root: ${workspaceRoot}`);
  });

  test("places base system prompt in the static (cacheable) prefix", () => {
    const parts = buildClaudeSystemPrompt({
      cwd: workspaceRoot,
      baseSystemPrompt: "Follow repository conventions.",
    });

    // Base system prompt lives in the static (cacheable) prefix, parts[0].
    expect(parts[0]).toContain("Follow repository conventions.");
    // Workspace context sits in the dynamic suffix (parts[2]).
    expect(parts[2]).toContain(
      "Resolve every relative filesystem path against the workspace root above.",
    );
  });

  test("always includes the Stave turn-behavior guardrail in the static prefix", () => {
    const parts = buildClaudeSystemPrompt({ cwd: workspaceRoot });
    // Guardrail is always present even when no base prompt is provided.
    expect(parts[0]).toContain("Stave runtime constraints");
    expect(parts[0]).toContain("AskUserQuestion");
    // Background-notification guardrail: turns must not end waiting on
    // background subagent / task completion notifications.
    expect(parts[0]).toContain("run_in_background: false");
    expect(parts[0]).toContain("continue that same agent once");
    expect(parts[0]).toContain("Never end merely by announcing");
  });

  test("always states the @web external-Chrome policy in the cacheable prefix", () => {
    const parts = buildClaudeSystemPrompt({ cwd: workspaceRoot });
    // Browser policy is unconditional: the model must know not to reach for
    // Chrome on the turns where Stave deliberately left it off.
    expect(parts[0]).toBe(
      [
        parts[0].split("\n\n")[0],
        REPLY_LANGUAGE_RULE,
        CLAUDE_STAVE_NATIVE_BROWSER_INSTRUCTIONS,
        WORKSPACE_SCRATCH_INSTRUCTION,
      ].join("\n\n"),
    );
    // The current Claude tool contract, not Codex's cua_repl.
    expect(parts[0]).toContain("mcp__claude-in-chrome__*");
    expect(parts[0]).not.toContain("cua_repl");
  });

  test("a primary turn's cached prefix says whose language to answer in; a secondary run's does not", () => {
    const primary = buildClaudeSystemPrompt({ cwd: workspaceRoot, responseStylePrompt: "Be brief." });
    // In the static prefix, so it is byte-stable across turns and tasks.
    expect(primary[0]).toContain(REPLY_LANGUAGE_RULE);
    expect(primary.slice(1).join("\n")).not.toContain(REPLY_LANGUAGE_RULE);
    // A judge or planner answers under its own prompt's output contract.
    expect(buildClaudeSystemPrompt({ cwd: workspaceRoot, secondaryReadOnly: true }).join("\n")).not.toContain(REPLY_LANGUAGE_RULE);
    // The user's language is whatever they write in: no language is fixed here.
    expect(REPLY_LANGUAGE_RULE).not.toMatch(/Korean|English|한국어/);
  });

  test("names the restricted execution modes that never get Chrome", () => {
    const joined = buildClaudeSystemPrompt({ cwd: workspaceRoot }).join(
      "\n\n",
    );
    expect(joined).toContain("only on interactive primary turns");
    expect(joined).not.toContain("plan mode");
    expect(joined).toContain("unattended automation");
    expect(joined).toContain("secondary read-only analysis");
    // Always mode: the model is told it may use Chrome without `@web`.
    expect(joined).toContain("Chrome tools are available on a turn without `@web`");
  });

  test("forbids substituting Lens, in-app, or desktop control for Chrome", () => {
    const joined = buildClaudeSystemPrompt({ cwd: workspaceRoot }).join(
      "\n\n",
    );
    expect(joined).toContain("`@web` means external Chrome only.");
    expect(joined).toContain("desktop in-app browser");
    expect(joined).toContain("desktop/computer UI control");
    // A win on another surface is not Chrome access.
    expect(joined).toContain(
      "do not treat a success on one of those surfaces as Chrome access",
    );
  });

  test("keeps provider-owned approvals and never reads session secrets", () => {
    const joined = buildClaudeSystemPrompt({ cwd: workspaceRoot }).join(
      "\n\n",
    );
    expect(joined).toContain("those approvals stay provider-owned");
    expect(joined).toContain(
      "never inspect or expose raw cookies, passwords, or session tokens",
    );
  });

  test("tells a writing turn about the scratch folder in the cacheable prefix", () => {
    const parts = buildClaudeSystemPrompt({ cwd: workspaceRoot });
    expect(parts[0]).toContain(WORKSPACE_SCRATCH_INSTRUCTION);
    expect(parts[0]).toContain(".stave/scratch/");
    // Relative only: the workspace path stays in the dynamic suffix.
    expect(WORKSPACE_SCRATCH_INSTRUCTION).not.toContain(workspaceRoot);
    expect(parts[2]).not.toContain(WORKSPACE_SCRATCH_INSTRUCTION);
    // The static prefix is the same text in every workspace.
    expect(buildClaudeSystemPrompt({ cwd: "/tmp/another-workspace" })[0]).toBe(parts[0]);
  });

  test("leaves the scratch folder out of a read-only secondary turn", () => {
    const joined = buildClaudeSystemPrompt({ cwd: workspaceRoot, secondaryReadOnly: true }).join("\n");
    expect(joined).not.toContain(WORKSPACE_SCRATCH_INSTRUCTION);
    expect(joined).not.toContain(".stave/scratch");
  });

  test("includes the Lens block only when the Stave local MCP is registered", () => {
    const withLens = buildClaudeSystemPrompt({
      cwd: workspaceRoot,
      hasStaveLocalMcp: true,
    }).join("\n\n");
    const withoutLens = buildClaudeSystemPrompt({
      cwd: workspaceRoot,
      hasStaveLocalMcp: false,
    }).join("\n\n");

    expect(withLens).toContain(CLAUDE_STAVE_LENS_INSTRUCTIONS);
    // Without the MCP none of the stave_lens_* tools exist, so the block would
    // be pure prompt overhead on every turn.
    expect(withoutLens).not.toContain(CLAUDE_STAVE_LENS_INSTRUCTIONS);
    expect(withoutLens).not.toContain("stave_lens_snapshot");
  });

  test("keeps dev-UI validation on Lens rather than external Chrome", () => {
    const joined = buildClaudeSystemPrompt({
      cwd: workspaceRoot,
      hasStaveLocalMcp: true,
    }).join("\n\n");
    expect(joined).toContain(
      "Keep rendered project UI verification in Lens.",
    );
    expect(joined).toContain(
      "a change to the current project requires visual inspection",
    );
  });
});

describe("resolveClaudeForegroundSubagentInput", () => {
  test("forces run_in_background to false when explicitly true", () => {
    const updated = resolveClaudeForegroundSubagentInput({
      toolName: "Agent",
      input: { prompt: "do work", run_in_background: true },
    });
    expect(updated).toEqual({ prompt: "do work", run_in_background: false });
  });

  test("forces run_in_background to false when omitted (background-by-default CLIs)", () => {
    const updated = resolveClaudeForegroundSubagentInput({
      toolName: "Agent",
      input: { prompt: "do work" },
    });
    expect(updated).toEqual({ prompt: "do work", run_in_background: false });
  });

  test("returns undefined when the call is already foreground", () => {
    expect(
      resolveClaudeForegroundSubagentInput({
        toolName: "Agent",
        input: { prompt: "do work", run_in_background: false },
      }),
    ).toBeUndefined();
  });

  test("leaves remote-isolation agents untouched (always background at CLI level)", () => {
    expect(
      resolveClaudeForegroundSubagentInput({
        toolName: "Agent",
        input: { prompt: "do work", isolation: "remote" },
      }),
    ).toBeUndefined();
  });

  test("never rewrites other tools, including background Bash", () => {
    expect(
      resolveClaudeForegroundSubagentInput({
        toolName: "Bash",
        input: { command: "bun run dev", run_in_background: true },
      }),
    ).toBeUndefined();
  });

  test("ignores malformed non-object inputs", () => {
    expect(
      resolveClaudeForegroundSubagentInput({ toolName: "Agent", input: null }),
    ).toBeUndefined();
    expect(
      resolveClaudeForegroundSubagentInput({
        toolName: "Agent",
        input: "prompt",
      }),
    ).toBeUndefined();
  });
});

describe("createClaudeSubagentPreToolUseHook", () => {
  const signal = new AbortController().signal;
  const baseHookInput = {
    session_id: "session",
    transcript_path: "/tmp/transcript",
    cwd: workspaceRoot,
  };

  test("returns updatedInput without a permissionDecision for Agent calls", async () => {
    const output = await createClaudeSubagentPreToolUseHook()(
      {
        ...baseHookInput,
        hook_event_name: "PreToolUse",
        tool_name: "Agent",
        tool_input: { prompt: "do work", run_in_background: true },
        tool_use_id: "toolu_1",
      } as Parameters<ReturnType<typeof createClaudeSubagentPreToolUseHook>>[0],
      "toolu_1",
      { signal },
    );

    expect(output).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        updatedInput: { prompt: "do work", run_in_background: false },
      },
    });
    // The permission flow (canUseTool / plan-mode gates) must still run for
    // the rewritten call, so the hook never emits a permissionDecision.
    expect(output.hookSpecificOutput).not.toHaveProperty("permissionDecision");
  });

  test("is a no-op for non-Agent tools", async () => {
    const output = await createClaudeSubagentPreToolUseHook()(
      {
        ...baseHookInput,
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command: "bun run dev", run_in_background: true },
        tool_use_id: "toolu_2",
      } as Parameters<ReturnType<typeof createClaudeSubagentPreToolUseHook>>[0],
      "toolu_2",
      { signal },
    );

    expect(output).toEqual({});
  });
});

describe("claudeAskUserQuestionPreToolUseHook", () => {
  test("forces AskUserQuestion through the host interaction callback", async () => {
    const output = await claudeAskUserQuestionPreToolUseHook(
      {
        hook_event_name: "PreToolUse",
        tool_name: "AskUserQuestion",
        tool_input: { questions: [] },
        tool_use_id: "ask-1",
        session_id: "session-1",
        transcript_path: "/tmp/transcript.jsonl",
        cwd: workspaceRoot,
        permission_mode: "bypassPermissions",
      },
      "ask-1",
      { signal: new AbortController().signal },
    );

    expect(output).toMatchObject({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "ask",
      },
    });
  });
});

describe("resolveClaudeAgentProgressSummaries", () => {
  test("preserves explicit false so the SDK can be forced off", () => {
    expect(resolveClaudeAgentProgressSummaries(false)).toBe(false);
  });

  test("returns undefined when no override is set", () => {
    expect(resolveClaudeAgentProgressSummaries(undefined)).toBeUndefined();
  });
});

describe("buildClaudeQueryOptions", () => {
  test("delivers inline settings over stdin only for the pinned CLI", () => {
    for (const claudeExecutablePath of ["", "/tmp/bin/claude"]) {
      const args = { cwd: workspaceRoot, claudeExecutablePath, model: "sonnet", abortController: new AbortController() };
      const delivery = claudeExecutablePath ? "argv" : "initialize";
      expect(buildClaudeQueryOptions(args).settingsDelivery).toBe(delivery);
      expect(buildClaudeQueryOptions({ ...args, secondaryReadOnly: true }).settingsDelivery).toBe(delivery);
      expect(buildClaudeReadOnlyPromptOptions(args).settingsDelivery).toBe(delivery);
    }
  });

  test("uses adaptive thinking for Opus 5.5 even with a saved legacy mode", () => {
    for (const model of ["claude-opus-5-5", "claude-opus-5-5[1m]"]) {
      for (const claudeThinkingMode of ["disabled", "enabled", "adaptive"] as const) {
        expect(buildClaudeQueryOptions({
          cwd: workspaceRoot,
          claudeExecutablePath: "",
          runtimeOptions: { model, claudeThinkingMode },
        }).thinking).toEqual({ type: "adaptive" });
      }
    }
    expect(buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: { model: "claude-opus-5", claudeThinkingMode: "disabled" },
    }).thinking).toEqual({ type: "disabled" });
  });

  test("uses adaptive thinking for Sonnet 5.5 and omits fast mode", () => {
    for (const model of ["claude-sonnet-5-5", "claude-sonnet-5-5[1m]"]) {
      const options = buildClaudeQueryOptions({
        cwd: workspaceRoot,
        claudeExecutablePath: "",
        runtimeOptions: { model, claudeThinkingMode: "disabled", claudeFastMode: true },
      });
      expect(options.thinking).toEqual({ type: "adaptive" });
      expect(options.settings).toBeUndefined();
    }
    const previous = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: {
        model: "claude-sonnet-5",
        claudeThinkingMode: "disabled",
        claudeFastMode: true,
      },
    });
    expect(previous.thinking).toEqual({ type: "disabled" });
    expect(previous.settings).toEqual({ fastMode: true });
  });

  test("lets the prompt-suggestions setting only turn suggestions off", () => {
    const base = { cwd: workspaceRoot, claudeExecutablePath: "" };
    // Conversation turn follows the setting, defaulting to on.
    expect(
      buildClaudeQueryOptions({ ...base, promptSuggestions: true })
        .promptSuggestions,
    ).toBe(true);
    expect(
      buildClaudeQueryOptions({
        ...base,
        promptSuggestions: true,
        runtimeOptions: { claudePromptSuggestions: false },
      }).promptSuggestions,
    ).toBe(false);
    // Aux lanes and control queries pass false; the setting must not re-enable
    // a suggestion request nobody can see.
    expect(
      buildClaudeQueryOptions({
        ...base,
        promptSuggestions: false,
        runtimeOptions: { claudePromptSuggestions: true },
      }).promptSuggestions,
    ).toBe(false);
    expect(
      buildClaudeQueryOptions({
        ...base,
        runtimeOptions: { claudePromptSuggestions: true },
      }).promptSuggestions,
    ).toBe(false);
  });

  test("enables Claude's native Chrome integration only when requested", () => {
    const enabled = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      providerBrowserRequested: true,
    });
    const disabled = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
    });

    expect(enabled.extraArgs).toEqual({ chrome: null });
    expect(disabled.extraArgs).toEqual({ "no-chrome": null });
  });

  test("watches WebFetch for auth walls only when a fallback is possible", () => {
    const watching = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      providerBrowserAutoFallback: true,
    });
    expect(watching.hooks?.PostToolUse?.[0]?.matcher).toBe("^WebFetch$");

    // Setting off: nothing would act on a detection.
    expect(
      buildClaudeQueryOptions({
        cwd: workspaceRoot,
        claudeExecutablePath: "",
      }).hooks?.PostToolUse,
    ).toBeUndefined();

    // Browser already attached (`@web` or Always mode): point at Chrome
    // instead of queueing a fallback, whatever the fallback setting says.
    for (const providerBrowserAutoFallback of [true, false]) {
      const attached = buildClaudeQueryOptions({
        cwd: workspaceRoot,
        claudeExecutablePath: "",
        providerBrowserRequested: true,
        providerBrowserAutoFallback,
      }).hooks?.PostToolUse;
      expect(attached?.[0]?.matcher).toBe("^WebFetch$");
      expect(attached?.[0]?.hooks).toEqual([
        claudeWebFetchAuthWallBrowserAttachedPostToolUseHook,
      ]);
    }
  });

  test("points a browser-attached turn at the Chrome tools after an auth wall", async () => {
    const blocked = await claudeWebFetchAuthWallBrowserAttachedPostToolUseHook(
      {
        hook_event_name: "PostToolUse",
        session_id: "s1",
        transcript_path: "/tmp/t",
        cwd: workspaceRoot,
        tool_name: "WebFetch",
        tool_input: { url: "https://wiki.corp.example/page" },
        tool_response: "Request failed with status code 401",
        tool_use_id: "t1",
      },
      "t1",
      { signal: new AbortController().signal },
    );
    const context = (
      blocked.hookSpecificOutput as { additionalContext?: string } | undefined
    )?.additionalContext;
    expect(context).toContain("mcp__claude-in-chrome__");
    expect(context).not.toContain("retry with the browser attached afterwards");
  });

  test("tells the model to stop re-fetching a blocked host", async () => {
    const blocked = await claudeWebFetchAuthWallPostToolUseHook(
      {
        hook_event_name: "PostToolUse",
        session_id: "s1",
        transcript_path: "/tmp/t",
        cwd: workspaceRoot,
        tool_name: "WebFetch",
        tool_input: { url: "https://claude.ai/code/artifact/abc" },
        tool_response: "Request failed with status code 403",
        tool_use_id: "t1",
      },
      "t1",
      { signal: new AbortController().signal },
    );
    expect(
      (blocked.hookSpecificOutput as { additionalContext?: string } | undefined)
        ?.additionalContext,
    ).toContain("login wall");

    for (const quiet of [
      { tool_name: "WebFetch", tool_response: "404 Not Found" },
      { tool_name: "WebSearch", tool_response: "HTTP 403 Forbidden" },
    ]) {
      const result = await claudeWebFetchAuthWallPostToolUseHook(
        {
          hook_event_name: "PostToolUse",
          session_id: "s1",
          transcript_path: "/tmp/t",
          cwd: workspaceRoot,
          tool_input: {},
          tool_use_id: "t2",
          ...quiet,
        },
        "t2",
        { signal: new AbortController().signal },
      );
      expect(result).toEqual({});
    }
  });

  test("forces AskUserQuestion through Stave while preserving SDK bypass mode", () => {
    const canUseTool = async () =>
      ({ behavior: "allow", updatedInput: {} }) as const;
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      permissionMode: "bypassPermissions",
      canUseTool,
    });

    expect(options.permissionMode).toBe("bypassPermissions");
    expect(options.canUseTool).toBe(canUseTool);
    expect(options.allowDangerouslySkipPermissions).toBe(true);
    expect(options.hooks?.PreToolUse).toContainEqual({
      matcher: "^AskUserQuestion$",
      hooks: [claudeAskUserQuestionPreToolUseHook],
    });
  });

  test("states installed-plugin enablement through the flag settings layer", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      enabledPlugins: { "eli5@claude-community": true, "old@shop": false },
    });

    // `plugins` only accepts local paths, so marketplace installs have to ride
    // on inline settings — the layer that outranks user/project/local.
    expect(options.settings).toEqual({
      enabledPlugins: { "eli5@claude-community": true, "old@shop": false },
    });
  });

  test("keeps fast mode alongside installed-plugin enablement", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: { claudeFastMode: true },
      enabledPlugins: { "eli5@claude-community": true },
    });

    expect(options.settings).toEqual({
      fastMode: true,
      enabledPlugins: { "eli5@claude-community": true },
    });
  });

  test("keeps secondary read-only turns free of installed plugins", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      secondaryReadOnly: true,
      enabledPlugins: { "eli5@claude-community": true },
    });

    expect(options.plugins).toEqual([]);
    expect(options.settings).not.toHaveProperty("enabledPlugins");
  });

  test("omits inline settings when nothing needs stating", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      enabledPlugins: {},
    });

    expect(options).not.toHaveProperty("settings");
  });

  test("omits resumeSessionAt when no Claude session is being resumed", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: {
        claudeResumeSessionAt: "message-uuid",
      },
    });

    expect(options).not.toHaveProperty("resume");
    expect(options).not.toHaveProperty("resumeSessionAt");
  });

  test("omits forkSession when no Claude session is being resumed", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: {
        claudeForkSession: true,
      },
    });

    expect(options).not.toHaveProperty("resume");
    expect(options).not.toHaveProperty("forkSession");
  });

  test("forwards resumeSessionAt only with a Claude resume session id", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      resume: "session-id",
      runtimeOptions: {
        claudeForkSession: true,
        claudeResumeSessionAt: "message-uuid",
      },
    });

    expect(options).toMatchObject({
      resume: "session-id",
      forkSession: true,
      resumeSessionAt: "message-uuid",
    });
  });

  test("builds deny-only sandbox credential rules from names and paths", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: {
        claudeSandboxEnabled: true,
        claudeSandboxCredentialFiles: [
          "/tmp/service-token",
          " /tmp/service-token ",
        ],
        claudeSandboxCredentialEnvVars: [
          "SERVICE_TOKEN",
          " SERVICE_TOKEN ",
          "INVALID-NAME",
        ],
      },
    });

    expect(options.sandbox).toMatchObject({
      enabled: true,
      credentials: {
        files: [{ path: "/tmp/service-token", mode: "deny" }],
        envVars: [{ name: "SERVICE_TOKEN", mode: "deny" }],
      },
    });
  });

  test("a read-only sandbox overrides the toggles, denies writes and auto-allows nothing", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: {
        claudePermissionMode: "dontAsk",
        claudeSandboxEnabled: false,
        claudeAllowUnsandboxedCommands: true,
        claudeSandboxReadOnly: true,
        claudeAllowedTools: ["Read", "Bash(git status:*)"],
        claudeDisallowedTools: ["Edit", "Write"],
      },
    });

    expect(options.sandbox).toMatchObject({
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: false,
      filesystem: { denyWrite: [workspaceRoot] },
    });
    expect(options).toMatchObject({
      permissionMode: "dontAsk",
      allowedTools: ["Read", "Bash(git status:*)"],
      disallowedTools: ["Edit", "Write", "EnterPlanMode", "ExitPlanMode"],
    });
    const ordinary = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: { claudeSandboxEnabled: true },
    });
    expect(ordinary.sandbox).not.toHaveProperty("filesystem");
    expect(ordinary.sandbox).not.toHaveProperty("autoAllowBashIfSandboxed");
  });

  test("does not let injected secrets override runtime-owned environment", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      secretEnv: {
        PATH: "attacker-controlled",
        SAFE_SERVICE_TOKEN: "placeholder-value",
      },
    });

    expect(options.env?.PATH).not.toBe("attacker-controlled");
    expect(options.env?.SAFE_SERVICE_TOKEN).toBe("placeholder-value");
  });

  test("drops reserved secret names instead of relying on env merge order", () => {
    // The guarantee must not depend on the runtime-owned env happening to emit
    // the reserved key: spread order only decides the winner for keys that env
    // actually contains. Reserved names are stripped from the bound secrets, so
    // every reserved name is absent no matter what the env builder returns.
    const reservedSecretEnv = Object.fromEntries(
      RESERVED_ENV_VAR_NAMES.map((name) => [
        name,
        `attacker-controlled-${name}`,
      ]),
    );
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      secretEnv: {
        ...reservedSecretEnv,
        SAFE_SERVICE_TOKEN: "placeholder-value",
      },
    });

    for (const name of RESERVED_ENV_VAR_NAMES) {
      expect(options.env?.[name]).not.toBe(`attacker-controlled-${name}`);
    }
    expect(options.env?.SAFE_SERVICE_TOKEN).toBe("placeholder-value");
  });

  test("always registers the subagent hooks; auto mode never rewrites an Agent call; read-only turns get no scratch folder line", async () => {
    const signal = new AbortController().signal;
    const agentCall: PreToolUseHookInput = {
      hook_event_name: "PreToolUse",
      tool_name: "Agent",
      tool_input: { description: "Research", prompt: "Read and report." },
      tool_use_id: "toolu_1",
      session_id: "session",
      transcript_path: "/tmp/transcript",
      cwd: workspaceRoot,
    };
    const subagentStart: SubagentStartHookInput = {
      hook_event_name: "SubagentStart",
      agent_id: "agent-1",
      agent_type: "researcher",
      session_id: "session",
      transcript_path: "/tmp/transcript",
      cwd: workspaceRoot,
    };

    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
    });
    const preToolUse = options.hooks?.PreToolUse ?? [];
    expect(preToolUse.map((entry) => entry.matcher)).toEqual(["^AskUserQuestion$", "^Agent$"]);
    expect(preToolUse[0]?.hooks).toEqual([claudeAskUserQuestionPreToolUseHook]);
    const agentHook = preToolUse[1]!.hooks[0]!;
    expect(await agentHook({ ...agentCall, permission_mode: "acceptEdits" }, "toolu_1", { signal })).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        updatedInput: { description: "Research", prompt: "Read and report.", run_in_background: false },
      },
    });

    const auto = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      permissionMode: "auto",
    });
    const autoAgentHook = auto.hooks!.PreToolUse![1]!.hooks[0]!;
    expect(await autoAgentHook(agentCall, "toolu_1", { signal })).toEqual({});

    const startHook = auto.hooks!.SubagentStart![0]!.hooks[0]!;
    const started = await startHook(subagentStart, undefined, { signal });
    expect(started).toMatchObject({
      hookSpecificOutput: {
        hookEventName: "SubagentStart",
        additionalContext: expect.stringContaining(path.join(workspaceRoot, ".stave", "scratch", "agents", "researcher-")),
      },
    });

    const readOnly = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      secondaryReadOnly: true,
    });
    const readOnlyStarted = await readOnly.hooks!.SubagentStart![0]!.hooks[0]!(subagentStart, undefined, { signal });
    expect(readOnlyStarted).toMatchObject({
      hookSpecificOutput: {
        hookEventName: "SubagentStart",
        additionalContext: expect.stringContaining("run_in_background: false"),
      },
    });
    expect(JSON.stringify(readOnlyStarted)).not.toContain(".stave");
  });

  test("omits fallbackModel when it matches the primary model", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: {
        model: "claude-sonnet-4-6",
        claudeFallbackModel: "claude-sonnet-4-6",
      },
    });

    expect(options).toMatchObject({
      model: "claude-sonnet-4-6",
    });
    expect(options).not.toHaveProperty("fallbackModel");
  });

  test("removes duplicate and primary models from fallbackModel lists", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: {
        model: "claude-sonnet-4-6",
        claudeFallbackModel:
          "claude-sonnet-4-6, claude-haiku-4-5, claude-haiku-4-5",
      },
    });

    expect(options).toMatchObject({
      model: "claude-sonnet-4-6",
      fallbackModel: "claude-haiku-4-5",
    });
  });

  test("falls back from Fable 5.2 to Fable 5.1 when no fallback is configured", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: { model: "claude-fable-5-2" },
    });

    expect(options).toMatchObject({
      model: "claude-fable-5-2",
      fallbackModel: "claude-fable-5-1",
    });
  });

  test("falls back from Haiku 5.5 to Haiku 4.5 when no fallback is configured", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: { model: "claude-haiku-5-5" },
    });

    expect(options).toMatchObject({
      model: "claude-haiku-5-5",
      fallbackModel: "claude-haiku-4-5",
    });
  });

  test("keeps an explicitly configured fallback over the catalog default", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: {
        model: "claude-haiku-5-5",
        claudeFallbackModel: "claude-sonnet-5-5",
      },
    });

    expect(options).toMatchObject({ fallbackModel: "claude-sonnet-5-5" });
  });

  test("omits effort for Claude Haiku, which rejects the field", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      runtimeOptions: {
        model: "claude-haiku-4-5",
        claudeEffort: "high",
      },
    });

    expect(options).toMatchObject({
      model: "claude-haiku-4-5",
    });
    expect(options).not.toHaveProperty("effort");
  });
});

describe("buildClaudeReadOnlyPromptOptions", () => {
  test("uses a fresh one-turn sandbox with no tools or inherited state", () => {
    const options = buildClaudeReadOnlyPromptOptions({
      cwd: workspaceRoot,
      model: "claude-fable-5-1",
      effort: "xhigh",
      abortController: new AbortController(),
      claudeExecutablePath: "/opt/claude",
    });

    expect(options).toMatchObject({
      cwd: workspaceRoot,
      model: "claude-fable-5-1",
      effort: "xhigh",
      maxTurns: 1,
      permissionMode: "dontAsk",
      tools: [],
      allowedTools: [],
      skills: [],
      settingSources: [],
      strictMcpConfig: true,
      mcpServers: {},
      sandbox: {
        enabled: true,
        allowUnsandboxedCommands: false,
      },
      pathToClaudeCodeExecutable: "/opt/claude",
    });
    expect(options).not.toHaveProperty("resume");
    expect(options).not.toHaveProperty("plugins");
    expect(options).not.toHaveProperty("agent");
    expect(options).not.toHaveProperty("fallbackModel");
  });

  test("a Haiku 5.5 read-only prompt falls back to Haiku 4.5", () => {
    const options = buildClaudeReadOnlyPromptOptions({
      cwd: workspaceRoot,
      model: "claude-haiku-5-5",
      effort: "low",
      abortController: new AbortController(),
      claudeExecutablePath: "/opt/claude",
    });

    expect(options).toMatchObject({
      model: "claude-haiku-5-5",
      effort: "low",
      fallbackModel: "claude-haiku-4-5",
    });
  });

  test("omits effort for a Haiku read-only prompt even when the caller supplies one", () => {
    const options = buildClaudeReadOnlyPromptOptions({
      cwd: workspaceRoot,
      model: "claude-haiku-4-5",
      effort: "medium",
      abortController: new AbortController(),
      claudeExecutablePath: "/opt/claude",
    });

    expect(options).toMatchObject({
      model: "claude-haiku-4-5",
    });
    expect(options).not.toHaveProperty("effort");
  });

  test("resumes only the isolated role session supplied by the caller", () => {
    const options = buildClaudeReadOnlyPromptOptions({
      cwd: workspaceRoot,
      model: "claude-fable-5-1",
      effort: "xhigh",
      abortController: new AbortController(),
      claudeExecutablePath: "/opt/claude",
      resumeSessionId: "advisor-session-1",
    });

    expect(options).toMatchObject({ resume: "advisor-session-1" });
  });
});

describe("consumeClaudeReadOnlyPromptStream", () => {
  test("waits through intermediate SDK events for a delayed final result", async () => {
    async function* messages(): AsyncGenerator<SDKMessage> {
      yield { type: "assistant" } as SDKMessage;
      await new Promise((resolve) => setTimeout(resolve, 5));
      yield {
        type: "result",
        subtype: "success",
        is_error: false,
        result: "Use a longer effort-aware deadline.",
        modelUsage: { "actual-haiku": {} },
        usage: { input_tokens: 12, output_tokens: 4 },
      } as SDKMessage;
    }
    const progress: string[] = [];

    const result = await consumeClaudeReadOnlyPromptStream({
      stream: messages(),
      label: "Advisor",
      onProgress: (event) => {
        progress.push(event.lastMessageType ?? event.stage);
      },
    });

    expect(result).toMatchObject({
      ok: true,
      text: "Use a longer effort-aware deadline.",
      model: "actual-haiku",
      usage: { type: "usage", inputTokens: 12, outputTokens: 4 },
    });
    expect(progress).toEqual(["assistant", "result"]);
  });

  test("retains the provider failure reason from a result event", async () => {
    async function* messages(): AsyncGenerator<SDKMessage> {
      yield {
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        errors: ["model unavailable"],
        usage: { input_tokens: 3, output_tokens: 0 },
      } as SDKMessage;
    }

    expect(
      await consumeClaudeReadOnlyPromptStream({
        stream: messages(),
        label: "Advisor",
      }),
    ).toMatchObject({
      ok: false,
      detail: "model unavailable",
    });
  });
});

describe("resolveClaudeDisallowedTools", () => {
  test("keeps runtime disallowed tools and always removes Claude's plan-mode tools", () => {
    // Stave has no plan mode, so the agent must not switch itself into one.
    expect(
      resolveClaudeDisallowedTools({
        runtimeDisallowedTools: ["Read"],
      }),
    ).toEqual(["Read", "EnterPlanMode", "ExitPlanMode"]);
  });

  test("leaves Write, Edit and TodoWrite to the permission mode", () => {
    const disallowed = resolveClaudeDisallowedTools({
      runtimeDisallowedTools: [],
    });
    for (const toolName of ["Write", "Edit", "MultiEdit", "TodoWrite"]) {
      expect(disallowed).not.toContain(toolName);
    }
  });
});

describe("SubagentProgressTracker", () => {
  const startAgent = (tracker: SubagentProgressTracker, toolUseId: string, subagentType = "general-purpose") =>
    tracker.trackEvent({
      type: "tool", toolUseId, toolName: "Agent", state: "input-streaming",
      input: JSON.stringify({ subagent_type: subagentType, description: `work ${toolUseId}`, prompt: "go" }),
    });

  test("progress that names nothing belongs to the only running agent", () => {
    const tracker = new SubagentProgressTracker();
    startAgent(tracker, "toolu_1");
    expect(buildClaudeSubagentProgressEvent({ summary: "Reading callers", resolution: tracker.resolveProgress({}) })).toEqual({
      type: "subagent_progress", toolUseId: "toolu_1", content: "Reading callers", binding: "authoritative",
    });
  });

  test("progress that names nothing stays unassigned while two agents run", () => {
    const tracker = new SubagentProgressTracker();
    startAgent(tracker, "toolu_1");
    startAgent(tracker, "toolu_2");
    expect(tracker.resolveProgress({})).toEqual({ resolvedBy: "unresolved" });
  });

  test("a name that matches no agent stays unassigned even with one running", () => {
    const tracker = new SubagentProgressTracker();
    startAgent(tracker, "toolu_1");
    expect(tracker.resolveProgress({ task_id: "mcp_task" })).toEqual({ agentId: "mcp_task", resolvedBy: "unresolved" });
    expect(tracker.resolveToolUseId({ task_id: "agent_x", subagent_type: "general-purpose" })).toBeUndefined();
    expect(tracker.resolveToolUseId({ agent_id: "agent_x" })).toBeUndefined();
    expect(tracker.resolveToolUseId({ tool_use_id: "toolu_x" })).toBeUndefined();
    expect(tracker.resolveToolUseId({ subagent_type: "Explore" })).toBeUndefined();
    expect(tracker.resolveToolUseId({ description: "other work" })).toBeUndefined();
    // The running agent's own type and description name it.
    expect(tracker.resolveToolUseId({ subagent_type: "general-purpose", description: "work toolu_1" })).toBe("toolu_1");
  });

  test("a task id reported at start routes that agent's progress, never a sibling's", () => {
    const tracker = new SubagentProgressTracker();
    startAgent(tracker, "toolu_a");
    startAgent(tracker, "toolu_b");
    tracker.processRawMessage({ type: "system", subtype: "task_started", task_id: "task_a", tool_use_id: "toolu_a", description: "work toolu_a" });
    tracker.processRawMessage({ type: "system", subtype: "task_started", task_id: "task_b", tool_use_id: "toolu_b", description: "work toolu_b" });
    expect(tracker.resolveProgress({ task_id: "task_a", subagent_type: "general-purpose" })).toEqual({
      toolUseId: "toolu_a", agentId: "task_a", resolvedBy: "task_id",
    });
    expect(tracker.resolveToolUseId({ task_id: "task_b" })).toBe("toolu_b");
  });

  // Reproduction: A is moved to the background, its tool_result returns, then
  // progress naming only A's task id and type arrives while B is the only
  // pending agent. It used to land on B.
  test("a backgrounded agent's progress never lands on the agent still running", () => {
    const unregistered = new SubagentProgressTracker();
    startAgent(unregistered, "toolu_a");
    startAgent(unregistered, "toolu_b");
    unregistered.trackEvent({ type: "tool_result", tool_use_id: "toolu_a", output: "Agent is running in the background." });
    expect(unregistered.resolveProgress({ task_id: "task_a", subagent_type: "general-purpose" })).toEqual({
      agentId: "task_a", resolvedBy: "unresolved",
    });

    const tracker = new SubagentProgressTracker();
    startAgent(tracker, "toolu_a");
    startAgent(tracker, "toolu_b");
    tracker.processRawMessage({ type: "system", subtype: "task_started", task_id: "task_a", tool_use_id: "toolu_a", is_backgrounded: false });
    tracker.processRawMessage({ type: "system", subtype: "task_updated", task_id: "task_a", patch: { is_backgrounded: true } });
    tracker.trackEvent({ type: "tool_result", tool_use_id: "toolu_a", output: "Agent is running in the background." });
    const progress = { task_id: "task_a", subagent_type: "general-purpose", description: "work toolu_a" };
    expect(tracker.resolveProgress(progress)).toEqual({ toolUseId: "toolu_a", agentId: "task_a", resolvedBy: "task_id" });
    // Once it settles, its late progress revives nothing and still is not B's.
    tracker.processRawMessage({ type: "system", subtype: "task_notification", task_id: "task_a", status: "completed" });
    expect(tracker.resolveProgress(progress)).toEqual({ agentId: "task_a", resolvedBy: "unresolved" });
    // A finished agent's type and description match it, not the running one.
    expect(tracker.resolveToolUseId({ subagent_type: "general-purpose", description: "work toolu_a" })).toBeUndefined();
    // Same type, two agents: the type alone names neither.
    expect(tracker.resolveToolUseId({ subagent_type: "general-purpose" })).toBeUndefined();
    expect(tracker.resolveToolUseId({})).toBe("toolu_b");
  });

  test("live and replayed progress rows match for the background sequence", () => {
    const tracker = new SubagentProgressTracker();
    const events: NormalizedProviderEvent[] = [];
    const emit = (event: BridgeEvent) => {
      tracker.trackEvent(event);
      events.push(event as NormalizedProviderEvent);
    };
    const agentInput = (id: string) => JSON.stringify({ subagent_type: "general-purpose", description: `work ${id}` });
    emit({ type: "tool", toolUseId: "toolu_a", toolName: "Agent", input: agentInput("toolu_a"), state: "input-available" });
    emit({ type: "tool", toolUseId: "toolu_b", toolName: "Agent", input: agentInput("toolu_b"), state: "input-available" });
    tracker.processRawMessage({ type: "system", subtype: "task_started", task_id: "task_a", tool_use_id: "toolu_a", is_backgrounded: true });
    emit({ type: "tool_result", tool_use_id: "toolu_a", output: "Agent is running in the background." });
    for (const [summary, message] of [
      ["A reads files", { task_id: "task_a", subagent_type: "general-purpose" }],
      ["unknown task", { task_id: "task_z", subagent_type: "general-purpose" }],
      ["B is alone", {}],
    ] as const) {
      emit(buildClaudeSubagentProgressEvent({ summary, resolution: tracker.resolveProgress(message) }));
    }
    const base = { taskId: "task-1", provider: "claude-code" as const, model: "claude-opus", turnId: "turn-1" };
    const initial: ChatMessage[] = [{ id: "task-1-m-0", role: "user", model: "claude-opus", providerId: "claude-code", content: "go", parts: [] }];
    const replayed = replayProviderEventsToTaskState({ ...base, messages: initial, events }).messages;
    const live = events.reduce(
      (messages, event) => replayProviderEventsToTaskState({ ...base, messages, events: [event] }).messages,
      initial,
    );
    for (const messages of [replayed, live]) {
      const parts = messages.at(-1)!.parts;
      const row = (id: string) => parts.find((part): part is ToolUsePart => part.type === "tool_use" && part.toolUseId === id);
      expect(row("toolu_a")?.progressMessages).toEqual(["A reads files"]);
      expect(row("toolu_b")?.progressMessages).toEqual(["B is alone"]);
      expect(parts.filter((part) => part.type === "system_event")).toEqual([
        { type: "system_event", content: "Subagent progress: unknown task" },
      ]);
    }
    expect(live.at(-1)!.parts).toEqual(replayed.at(-1)!.parts);
  });

  // Reproduction: a resumed subagent keeps its task id and gets a new run id.
  // A late event of the earlier run, without a tool use id, used to land on
  // the resumed run's card.
  test("progress of an earlier run never lands on the resumed run's card", () => {
    const system = (subtype: string, fields: Record<string, unknown>) => ({ type: "system", subtype, task_id: "task_x", ...fields });
    // The resumed run's turn: only its card exists.
    const resumed = new SubagentProgressTracker();
    startAgent(resumed, "toolu_b");
    resumed.processRawMessage(system("task_started", { run_id: "run_2", tool_use_id: "toolu_b", is_backgrounded: true }));
    resumed.trackEvent({ type: "tool_result", tool_use_id: "toolu_b", output: "Agent is running in the background." });
    expect(resumed.resolveProgress({ task_id: "task_x", run_id: "run_1" })).toEqual({ agentId: "task_x", resolvedBy: "unresolved" });
    // The earlier run's late notification does not settle the resumed card.
    resumed.processRawMessage(system("task_notification", { run_id: "run_1", status: "completed" }));
    expect(resumed.resolveProgress({ task_id: "task_x", run_id: "run_2" })).toEqual({ toolUseId: "toolu_b", agentId: "task_x", resolvedBy: "task_id" });

    // Both runs in one turn: each run's progress goes to its own card.
    const both = new SubagentProgressTracker();
    startAgent(both, "toolu_a");
    both.processRawMessage(system("task_started", { run_id: "run_1", tool_use_id: "toolu_a", is_backgrounded: true }));
    both.trackEvent({ type: "tool_result", tool_use_id: "toolu_a", output: "Agent is running in the background." });
    startAgent(both, "toolu_b");
    both.processRawMessage(system("task_started", { run_id: "run_2", tool_use_id: "toolu_b", is_backgrounded: true }));
    expect(both.resolveToolUseId({ task_id: "task_x", run_id: "run_1" })).toBe("toolu_a");
    expect(both.resolveToolUseId({ task_id: "task_x", run_id: "run_2" })).toBe("toolu_b");
    // Without a run id the task id names two cards, so neither.
    expect(both.resolveToolUseId({ task_id: "task_x" })).toBeUndefined();
    // A run no card belongs to stays unassigned.
    expect(both.resolveToolUseId({ task_id: "task_x", run_id: "run_3" })).toBeUndefined();
  });

  test("live and replayed progress rows match for a resumed run", () => {
    const tracker = new SubagentProgressTracker();
    const events: NormalizedProviderEvent[] = [];
    const emit = (event: BridgeEvent) => {
      tracker.trackEvent(event);
      events.push(event as NormalizedProviderEvent);
    };
    emit({ type: "tool", toolUseId: "toolu_b", toolName: "Agent", input: JSON.stringify({ subagent_type: "general-purpose", description: "resume" }), state: "input-available" });
    tracker.processRawMessage({ type: "system", subtype: "task_started", task_id: "task_x", run_id: "run_2", tool_use_id: "toolu_b", is_backgrounded: true });
    for (const [summary, message] of [
      ["earlier run, late", { task_id: "task_x", run_id: "run_1" }],
      ["resumed run", { task_id: "task_x", run_id: "run_2" }],
    ] as const) {
      emit(buildClaudeSubagentProgressEvent({ summary, resolution: tracker.resolveProgress(message) }));
    }
    const base = { taskId: "task-1", provider: "claude-code" as const, model: "claude-opus", turnId: "turn-1" };
    const initial: ChatMessage[] = [{ id: "task-1-m-0", role: "user", model: "claude-opus", providerId: "claude-code", content: "go", parts: [] }];
    const replayed = replayProviderEventsToTaskState({ ...base, messages: initial, events }).messages;
    const live = events.reduce(
      (messages, event) => replayProviderEventsToTaskState({ ...base, messages, events: [event] }).messages,
      initial,
    );
    for (const messages of [replayed, live]) {
      const parts = messages.at(-1)!.parts;
      const row = parts.find((part): part is ToolUsePart => part.type === "tool_use" && part.toolUseId === "toolu_b");
      expect(row?.progressMessages).toEqual(["resumed run"]);
      expect(parts.filter((part) => part.type === "system_event")).toEqual([
        { type: "system_event", content: "Subagent progress: earlier run, late" },
      ]);
    }
    expect(live.at(-1)!.parts).toEqual(replayed.at(-1)!.parts);
  });

  test("resolves progress from a tracked legacy Task tool event", () => {
    const tracker = new SubagentProgressTracker();
    tracker.trackEvent({
      type: "tool",
      toolName: "Task",
      toolUseId: "toolu_task",
      input: "{}",
      state: "input-streaming",
    });
    tracker.processRawMessage({
      type: "hook_started",
      input: { agent_id: "legacy-task", tool_use_id: "toolu_task" },
    });

    expect(tracker.resolveToolUseId({})).toBe("toolu_task");
    expect(tracker.resolveToolUseId({ agent_id: "legacy-task" })).toBe(
      "toolu_task",
    );
  });

  test("keeps Agent and legacy Task progress correlated independently", () => {
    const tracker = new SubagentProgressTracker();
    tracker.trackEvent({
      type: "tool",
      toolName: "Agent",
      toolUseId: "toolu_agent",
      input: "{}",
      state: "input-streaming",
    });
    tracker.trackEvent({
      type: "tool",
      toolName: "task",
      toolUseId: "toolu_task",
      input: "{}",
      state: "input-streaming",
    });

    expect(tracker.resolveToolUseId({ tool_use_id: "toolu_agent" })).toBe(
      "toolu_agent",
    );
    expect(tracker.resolveToolUseId({})).toBeUndefined();

    tracker.trackEvent({
      type: "tool_result",
      tool_use_id: "toolu_task",
      output: "done",
    });
    expect(tracker.resolveToolUseId({})).toBe("toolu_agent");
  });

  test("does not revive completed subagent work from late progress", () => {
    const tracker = new SubagentProgressTracker();
    const startEvent = {
      type: "tool" as const,
      toolName: "Agent",
      toolUseId: "toolu_agent",
      input: "{}",
      state: "input-streaming" as const,
    };
    tracker.trackEvent(startEvent);
    tracker.trackEvent(startEvent);
    tracker.processRawMessage({
      type: "hook_started",
      input: { agent_id: "agent-1", tool_use_id: "toolu_agent" },
    });
    tracker.trackEvent({
      type: "tool_result",
      tool_use_id: "toolu_agent",
      output: "done",
    });

    expect(
      tracker.resolveToolUseId({
        agent_id: "agent-1",
        tool_use_id: "toolu_agent",
      }),
    ).toBeUndefined();
    expect(tracker.resolveToolUseId({ agent_id: "agent-1" })).toBeUndefined();
    expect(tracker.resolveToolUseId({})).toBeUndefined();
  });

  test("leaves unidentified progress unassigned when multiple agents are pending", () => {
    const tracker = new SubagentProgressTracker();
    tracker.trackEvent({
      type: "tool",
      toolName: "agent",
      toolUseId: "toolu_1",
      input: "{}",
      state: "input-streaming",
    });
    tracker.trackEvent({
      type: "tool",
      toolName: "agent",
      toolUseId: "toolu_2",
      input: "{}",
      state: "input-streaming",
    });
    expect(tracker.resolveToolUseId({})).toBeUndefined();
  });

  test("removes completed agents from tracking", () => {
    const tracker = new SubagentProgressTracker();
    tracker.trackEvent({
      type: "tool",
      toolName: "agent",
      toolUseId: "toolu_1",
      input: "{}",
      state: "input-streaming",
    });
    tracker.trackEvent({
      type: "tool",
      toolName: "agent",
      toolUseId: "toolu_2",
      input: "{}",
      state: "input-streaming",
    });
    tracker.trackEvent({
      type: "tool_result",
      tool_use_id: "toolu_2",
      output: "done",
    });
    expect(tracker.resolveToolUseId({})).toBe("toolu_1");
  });

  test("ignores non-agent tool events", () => {
    const tracker = new SubagentProgressTracker();
    tracker.trackEvent({
      type: "tool",
      toolName: "Bash",
      toolUseId: "toolu_bash",
      input: "ls",
      state: "input-streaming",
    });
    expect(tracker.resolveToolUseId({})).toBeUndefined();
  });

  test("correlates via agent_id from hook metadata", () => {
    const tracker = new SubagentProgressTracker();
    tracker.trackEvent({
      type: "tool",
      toolName: "agent",
      toolUseId: "toolu_1",
      input: "{}",
      state: "input-streaming",
    });
    tracker.trackEvent({
      type: "tool",
      toolName: "agent",
      toolUseId: "toolu_2",
      input: "{}",
      state: "input-streaming",
    });

    // Hook message maps agent_id "A" to toolu_1
    tracker.processRawMessage({
      type: "hook_started",
      input: { agent_id: "A", tool_use_id: "toolu_1" },
    });
    // Hook message maps agent_id "B" to toolu_2
    tracker.processRawMessage({
      type: "hook_started",
      input: { agent_id: "B", tool_use_id: "toolu_2" },
    });

    // Progress from agent A resolves to toolu_1
    expect(tracker.resolveToolUseId({ agent_id: "A" })).toBe("toolu_1");
    // Progress from agent B resolves to toolu_2
    expect(tracker.resolveToolUseId({ agent_id: "B" })).toBe("toolu_2");
    tracker.processRawMessage({
      type: "hook_started", input: { agent_id: "A", tool_use_id: "toolu_2" },
    });
    expect(tracker.resolveToolUseId({ agent_id: "A" })).toBeUndefined();

  });

  test("uses direct tool_use_id on progress message when available", () => {
    const tracker = new SubagentProgressTracker();
    tracker.trackEvent({
      type: "tool",
      toolName: "agent",
      toolUseId: "toolu_1",
      input: "{}",
      state: "input-streaming",
    });
    tracker.trackEvent({
      type: "tool",
      toolName: "agent",
      toolUseId: "toolu_2",
      input: "{}",
      state: "input-streaming",
    });

    // Progress message carries its own tool_use_id
    expect(tracker.resolveToolUseId({ tool_use_id: "toolu_1" })).toBe(
      "toolu_1",
    );
  });

  test("returns undefined when no agents have been tracked", () => {
    const tracker = new SubagentProgressTracker();
    expect(tracker.resolveToolUseId({})).toBeUndefined();
  });

  test("an unmatched task id crosses the event boundary without a guessed call", () => {
    const tracker = new SubagentProgressTracker();
    tracker.trackEvent({
      type: "tool",
      toolName: "Task",
      toolUseId: "toolu_a",
      input: "{}",
      state: "input-streaming",
    });
    tracker.trackEvent({
      type: "tool",
      toolName: "Task",
      toolUseId: "toolu_b",
      input: "{}",
      state: "input-streaming",
    });

    const uncorrelated = buildClaudeSubagentProgressEvent({
      summary: "Reading callers",
      resolution: tracker.resolveProgress({ task_id: "agent_a" }),
    });
    expect(uncorrelated).toEqual({
      type: "subagent_progress",
      toolUseId: undefined,
      content: "Reading callers",
      agentId: "agent_a",
    });

    const direct = buildClaudeSubagentProgressEvent({
      summary: "Found 4",
      resolution: tracker.resolveProgress({
        tool_use_id: "toolu_a",
        task_id: "agent_a",
      }),
    });
    expect(direct).toMatchObject({
      toolUseId: "toolu_a",
      agentId: "agent_a",
      binding: "authoritative",
    });

    // No correlation at all carries no binding claim either way.
    const unresolvedTracker = new SubagentProgressTracker();
    const unresolved = buildClaudeSubagentProgressEvent({
      summary: "Working",
      resolution: unresolvedTracker.resolveProgress({}),
    });
    expect(unresolved).not.toHaveProperty("binding");
  });
});

describe("resolveClaudeApprovalDecisionTimeoutMs", () => {
  test("waits 45 minutes for interactive decisions by default", () => {
    expect(CLAUDE_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS).toBe(45 * 60 * 1000);
  });

  test("returns default when env var is unset", () => {
    expect(
      resolveClaudeApprovalDecisionTimeoutMs({ envValue: undefined }),
    ).toBe(CLAUDE_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS);
  });

  test("respects a positive integer env value", () => {
    expect(resolveClaudeApprovalDecisionTimeoutMs({ envValue: "60000" })).toBe(
      60000,
    );
  });

  test("falls back for non-numeric or non-positive env values", () => {
    expect(resolveClaudeApprovalDecisionTimeoutMs({ envValue: "abc" })).toBe(
      CLAUDE_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS,
    );
    expect(resolveClaudeApprovalDecisionTimeoutMs({ envValue: "0" })).toBe(
      CLAUDE_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS,
    );
    expect(resolveClaudeApprovalDecisionTimeoutMs({ envValue: "-5" })).toBe(
      CLAUDE_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS,
    );
  });
});

describe("waitForClaudeToolDecision", () => {
  test("resolves with the responder value and cancels the timeout", async () => {
    const controller = new AbortController();
    let resolver: ((value: boolean) => void) | null = null;
    let cleaned = false;
    const promise = waitForClaudeToolDecision<boolean>({
      signal: controller.signal,
      register: (resolve) => {
        resolver = resolve;
        return () => {
          cleaned = true;
        };
      },
      timeoutMs: 1_000,
    });
    // Simulate responder invoking the registered resolver.
    await Promise.resolve();
    resolver?.(true);
    await expect(promise).resolves.toBe(true);
    // Cleanup is only run on timeout/abort paths; on success we do not call it.
    expect(cleaned).toBe(false);
  });

  test("rejects with ClaudeToolDecisionTimeoutError when no responder arrives", async () => {
    const controller = new AbortController();
    let cleaned = false;
    const promise = waitForClaudeToolDecision<boolean>({
      signal: controller.signal,
      register: () => () => {
        cleaned = true;
      },
      timeoutMs: 10,
    });
    await expect(promise).rejects.toBeInstanceOf(
      ClaudeToolDecisionTimeoutError,
    );
    // Cleanup must run so the resolver registry does not leak.
    expect(cleaned).toBe(true);
  });

  test("abort beats a pending timeout", async () => {
    const controller = new AbortController();
    let cleaned = false;
    const promise = waitForClaudeToolDecision<boolean>({
      signal: controller.signal,
      register: () => () => {
        cleaned = true;
      },
      timeoutMs: 5_000,
    });
    controller.abort();
    await expect(promise).rejects.toThrow(
      "Claude tool permission request aborted.",
    );
    expect(cleaned).toBe(true);
  });

  test("announces only after the resolver is registered", async () => {
    const controller = new AbortController();
    let resolver: ((value: boolean) => void) | null = null;
    // An answer produced inside the announcing call is the whole point: the
    // event reaches its listener synchronously, so a listener that decides
    // immediately used to find no resolver at all.
    const promise = waitForClaudeToolDecision<boolean>({
      signal: controller.signal,
      register: (resolve) => {
        resolver = resolve;
        return () => {};
      },
      announce: () => {
        resolver?.(true);
      },
      timeoutMs: 1_000,
    });
    await expect(promise).resolves.toBe(true);
  });

  test("does not announce a request that is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    let announced = false;
    const promise = waitForClaudeToolDecision<boolean>({
      signal: controller.signal,
      register: (resolve) => {
        void resolve;
        return () => {};
      },
      announce: () => {
        announced = true;
      },
      timeoutMs: 1_000,
    });
    await expect(promise).rejects.toThrow(
      "Claude tool permission request aborted.",
    );
    expect(announced).toBe(false);
  });

  test("never times out when timeoutMs is 0", async () => {
    const controller = new AbortController();
    let resolver: ((value: boolean) => void) | null = null;
    const promise = waitForClaudeToolDecision<boolean>({
      signal: controller.signal,
      register: (resolve) => {
        resolver = resolve;
        return () => {};
      },
      timeoutMs: 0,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    resolver?.(false);
    await expect(promise).resolves.toBe(false);
  });
});

describe("buildClaudeApprovalTimeoutBridgeEvent", () => {
  test("emits a recoverable error event describing the approval timeout", () => {
    const event = buildClaudeApprovalTimeoutBridgeEvent({
      kind: "approval",
      toolName: "Edit",
      requestId: "req_1",
      timeoutMs: 45_000,
    });
    expect(event.type).toBe("error");
    if (event.type !== "error") {
      return;
    }
    expect(event.recoverable).toBe(true);
    expect(event.message).toContain("Edit");
    expect(event.message).toContain("req_1");
    expect(event.message).toContain("45s");
  });

  test("uses 'answer' wording for user_input timeouts", () => {
    const event = buildClaudeApprovalTimeoutBridgeEvent({
      kind: "user_input",
      toolName: "AskUserQuestion",
      requestId: "req_2",
      timeoutMs: 30_000,
    });
    expect(event.type).toBe("error");
    if (event.type !== "error") {
      return;
    }
    expect(event.message).toContain("answer");
  });
});

describe("parseClaudeQuestionList", () => {
  test("keeps questions whose options omit a description", () => {
    const questions = parseClaudeQuestionList({
      input: {
        questions: [
          {
            header: "Approach",
            question: "Which approach?",
            options: [{ label: "Option A" }, { label: "Option B" }],
          },
        ],
      },
    });
    expect(questions).toHaveLength(1);
    // Missing description falls back to the label so the question survives.
    expect(questions[0]?.options).toEqual([
      { label: "Option A", description: "Option A" },
      { label: "Option B", description: "Option B" },
    ]);
  });

  test("accepts bare-string options and `value` labels", () => {
    const questions = parseClaudeQuestionList({
      input: {
        questions: [
          {
            header: "Pick",
            question: "Pick one",
            options: ["Yes", { value: "no", description: "Do not proceed" }],
          },
        ],
      },
    });
    expect(questions[0]?.options).toEqual([
      { label: "Yes", description: "Yes" },
      { label: "no", description: "Do not proceed" },
    ]);
  });

  test("preserves an explicit description when present", () => {
    const questions = parseClaudeQuestionList({
      input: {
        questions: [
          {
            header: "H",
            question: "Q",
            options: [{ label: "A", description: "Detailed A" }],
            multiSelect: true,
          },
        ],
      },
    });
    expect(questions[0]).toMatchObject({
      options: [{ label: "A", description: "Detailed A" }],
      multiSelect: true,
    });
  });

  test("drops only options with no usable label", () => {
    const questions = parseClaudeQuestionList({
      input: {
        questions: [
          {
            header: "H",
            question: "Q",
            options: [{ description: "no label" }, { label: "Keep" }],
          },
        ],
      },
    });
    expect(questions[0]?.options).toEqual([
      { label: "Keep", description: "Keep" },
    ]);
  });

  test("keeps a later option recommended instead of defaulting to the first", () => {
    const questions = parseClaudeQuestionList({
      input: {
        questions: [
          {
            header: "Approach",
            question: "Which approach?",
            options: [
              { label: "Keep current", description: "Leave it." },
              {
                label: "Switch",
                description: "Use the safer path.",
                recommended: true,
              },
            ],
          },
        ],
      },
    });
    expect(questions[0]?.options).toEqual([
      { label: "Keep current", description: "Leave it." },
      {
        label: "Switch",
        description: "Use the safer path.",
        recommended: true,
      },
    ]);
    expect(questions[0]?.defaultValue).toBe("Switch");
  });

  test("resolves a question-level recommend pointer to the second option", () => {
    const questions = parseClaudeQuestionList({
      input: {
        questions: [
          {
            header: "Approach",
            question: "Which approach?",
            recommend: 1,
            options: [
              { label: "Keep current", description: "Leave it." },
              { label: "Switch", description: "Use the safer path." },
            ],
          },
        ],
      },
    });
    expect(questions[0]?.options[0]?.recommended).toBeUndefined();
    expect(questions[0]?.options[1]?.recommended).toBe(true);
    expect(questions[0]?.defaultValue).toBe("Switch");
  });
});

describe("Claude auto-mode read-only fast path and deny rules", () => {
  const base = {
    cwd: "/tmp/stave-auto-workspace",
    homeDir: "/tmp/stave-auto-home",
  };

  test("lets an ordinary workspace read through", () => {
    expect(
      shouldKeepClaudeReadOnlyPrompt({
        ...base,
        toolName: "Read",
        input: { file_path: "/tmp/stave-auto-workspace/src/index.ts" },
        protectedCredentialFiles: ["~/.config/service/credentials.json"],
      }),
    ).toBe(false);
    expect(
      shouldKeepClaudeReadOnlyPrompt({
        ...base,
        toolName: "Grep",
        input: { pattern: "TODO" },
        protectedCredentialFiles: ["~/.config/service/credentials.json"],
      }),
    ).toBe(false);
    expect(
      shouldKeepClaudeReadOnlyPrompt({
        ...base,
        toolName: "WebSearch",
        input: { query: "bun test" },
      }),
    ).toBe(false);
  });

  test("keeps asking when a user ask rule or the CLI requires a person", () => {
    expect(
      shouldKeepClaudeReadOnlyPrompt({
        ...base,
        toolName: "Read",
        input: { file_path: "/tmp/stave-auto-workspace/.env" },
        matchedAskRule: { source: "userSettings", toolName: "Read" },
      }),
    ).toBe(true);
    expect(
      shouldKeepClaudeReadOnlyPrompt({
        ...base,
        toolName: "Read",
        input: { file_path: "/tmp/stave-auto-workspace/.env" },
        defaultToNo: true,
      }),
    ).toBe(true);
  });

  test("never auto-allows a disallowed tool", () => {
    for (const rule of ["WebFetch", "webfetch", "WebFetch(domain:example.com)"]) {
      expect(
        shouldKeepClaudeReadOnlyPrompt({
          ...base,
          toolName: "WebFetch",
          input: { url: "https://example.com" },
          disallowedTools: [rule],
        }),
      ).toBe(true);
    }
  });

  test("never auto-allows reading or searching a protected credential path", () => {
    const protectedCredentialFiles = [
      "~/.config/service/credentials.json",
      "secrets/deploy-key",
    ];
    const kept = (toolName: string, input: Record<string, unknown>) =>
      shouldKeepClaudeReadOnlyPrompt({
        ...base,
        toolName,
        input,
        protectedCredentialFiles,
      });
    // The file itself, by absolute, home-relative and workspace-relative path.
    expect(
      kept("Read", { file_path: "/tmp/stave-auto-home/.config/service/credentials.json" }),
    ).toBe(true);
    expect(kept("Read", { file_path: "~/.config/service/credentials.json" })).toBe(true);
    expect(kept("Read", { file_path: "secrets/deploy-key" })).toBe(true);
    // A directory that contains it.
    expect(kept("Grep", { pattern: "token", path: "~/.config" })).toBe(true);
    expect(kept("LS", { path: "/tmp/stave-auto-home" })).toBe(true);
    expect(kept("Glob", { pattern: "~/.config/**/*.json" })).toBe(true);
    // Searching the workspace that holds a protected file.
    expect(kept("Grep", { pattern: "token" })).toBe(true);
    // A read with no recognizable target cannot be checked.
    expect(kept("Read", {})).toBe(true);
    // Unrelated paths stay on the fast path.
    expect(kept("Read", { file_path: "~/.config/other/settings.json" })).toBe(false);
  });

  test("auto mode still hands deny rules to the CLI, which applies them before Stave is asked", () => {
    const options = buildClaudeQueryOptions({
      cwd: workspaceRoot,
      claudeExecutablePath: "",
      permissionMode: "auto",
      runtimeOptions: {
        claudePermissionMode: "auto",
        claudeDisallowedTools: ["Read", "WebFetch"],
        claudeSandboxEnabled: true,
        claudeSandboxCredentialFiles: ["/tmp/service-token"],
      },
    });
    expect(options.permissionMode).toBe("auto");
    expect(options.disallowedTools).toEqual([
      "Read",
      "WebFetch",
      "EnterPlanMode",
      "ExitPlanMode",
    ]);
    expect(options.sandbox).toMatchObject({
      enabled: true,
      credentials: { files: [{ path: "/tmp/service-token", mode: "deny" }] },
    });
    expect(
      resolveClaudeDisallowedTools({
        runtimeDisallowedTools: ["Read"],
      }),
    ).toEqual(["Read", "EnterPlanMode", "ExitPlanMode"]);
  });

  test("a disallowed or protected read is not allowed in auto mode even if it reaches Stave", () => {
    const keepReadOnlyPrompt = shouldKeepClaudeReadOnlyPrompt({
      ...base,
      toolName: "Read",
      input: { file_path: "/tmp/stave-auto-workspace/README.md" },
      disallowedTools: ["Read"],
    });
    expect(
      resolveClaudePermissionModeDecision({
        permissionMode: "auto",
        toolName: "Read",
        keepReadOnlyPrompt,
      }),
    ).not.toBe("allow");
    // dontAsk keeps denying outright.
    expect(
      resolveClaudePermissionModeDecision({
        permissionMode: "dontAsk",
        toolName: "Bash",
      }),
    ).toBe("deny");
  });
});

describe("Claude auto-mode availability notice", () => {
  const models = [
    { value: "default", resolvedModel: "claude-sonnet-5", supportsAutoMode: true },
    { value: "opus", resolvedModel: "claude-opus-5-5", supportsAutoMode: true },
    { value: "haiku", resolvedModel: "claude-haiku-5" },
  ];

  test("reports a model without the SDK's supportsAutoMode flag as unavailable", () => {
    const availability = resolveClaudeAutoModeAvailability({
      initPermissionMode: "auto",
      initModel: "claude-haiku-5",
      models,
    });
    expect(availability).toBe("unavailable-model");
    expect(describeClaudeAutoModeFallback(availability)).toBe(
      "Auto isn't available for this model; Claude will ask before actions.",
    );
  });

  test("matches the session model by alias, canonical id or a 1M variant", () => {
    for (const initModel of ["claude-opus-5-5", "opus", "claude-opus-5-5[1m]"]) {
      expect(
        resolveClaudeAutoModeAvailability({ initPermissionMode: "auto", initModel, models }),
      ).toBe("available");
    }
    expect(describeClaudeAutoModeFallback("available")).toBeNull();
  });

  test("reports a CLI that fell back from the requested auto mode", () => {
    const availability = resolveClaudeAutoModeAvailability({
      initPermissionMode: "default",
      initModel: "claude-opus-5-5",
    });
    expect(availability).toBe("unavailable");
    expect(describeClaudeAutoModeFallback(availability)).toBe(
      "Auto isn't available right now; Claude will ask before actions.",
    );
  });

  test("does not guess when the SDK says nothing usable", () => {
    // No model list yet.
    expect(
      resolveClaudeAutoModeAvailability({ initPermissionMode: "auto", initModel: "claude-haiku-5" }),
    ).toBe("unknown");
    // A CLI that predates the flag sets it on no row at all.
    expect(
      resolveClaudeAutoModeAvailability({
        initPermissionMode: "auto",
        initModel: "claude-haiku-5",
        models: [{ value: "haiku", resolvedModel: "claude-haiku-5" }],
      }),
    ).toBe("unknown");
    // No row for the session's model.
    expect(
      resolveClaudeAutoModeAvailability({
        initPermissionMode: "auto",
        initModel: "claude-custom-gateway-model",
        models,
      }),
    ).toBe("unknown");
    expect(describeClaudeAutoModeFallback("unknown")).toBeNull();
  });
});


test("a rejected usage window becomes a terminal usage limit; a successful result clears the warning", () => {
  const rejected = resolveClaudeTurnStopReason({ message: { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1790400000 } } as never });
  expect(rejected).toBe("usage_limit");
  // An error result copies the synthetic message's stop_reason; the usage limit still wins.
  expect(resolveClaudeTurnStopReason({ message: { type: "result", is_error: true, stop_reason: "stop_sequence" } as never, currentStopReason: rejected })).toBe("usage_limit");
  expect(resolveClaudeTurnStopReason({ message: { type: "result", is_error: true, stop_reason: "max_tokens", errors: ["Usage limit reached"] } as never, currentStopReason: rejected })).toBe("usage_limit");
  // A cancellation is never reinterpreted as a usage limit.
  expect(resolveClaudeTurnStopReason({ message: { type: "result", is_error: true, stop_reason: "user_abort" } as never, currentStopReason: rejected })).toBe("user_abort");
  // A successful result keeps its own stop reason.
  expect(resolveClaudeTurnStopReason({ message: { type: "result", is_error: false, stop_reason: "max_tokens" } as never, currentStopReason: rejected })).toBe("max_tokens");
  expect(resolveClaudeTurnStopReason({ message: { type: "result", is_error: true } as never, currentStopReason: rejected })).toBe("usage_limit");
  expect(resolveClaudeTurnStopReason({ message: { type: "result", is_error: false, stop_reason: "end_turn" } as never, currentStopReason: rejected })).toBe("end_turn");
  expect(resolveClaudeTurnStopReason({ message: { type: "result", is_error: false } as never, currentStopReason: rejected })).toBeUndefined();
  expect(resolveClaudeStreamTerminalStopReason({ abortRequested: true, currentStopReason: rejected })).toBe("user_abort");
});

test("browse replaces browser guidance and keeps native Chrome off", () => {
  const common = { cwd: workspaceRoot, claudeExecutablePath: "", providerBrowserRequested: true };
  expect(buildClaudeQueryOptions({ ...common, runtimeOptions: { providerBrowserBackend: "browse" } }).extraArgs).toEqual({ "no-chrome": null });
  expect(buildClaudeQueryOptions(common).extraArgs).toEqual(buildClaudeQueryOptions({ ...common, runtimeOptions: { providerBrowserBackend: "native" } }).extraArgs);
  expect(buildClaudeSystemPrompt({ cwd: workspaceRoot })).toEqual(buildClaudeSystemPrompt({ cwd: workspaceRoot, providerBrowserBackend: "native" }));
  const browse = buildClaudeSystemPrompt({ cwd: workspaceRoot, providerBrowserBackend: "browse" }).join("\n");
  expect(browse).toContain("mcp__browse__*");
  expect(browse).not.toContain("mcp__claude-in-chrome__");
});

test("adds browse only on requested turns with an executable, preserving user servers", async () => {
  const { attachBrowseClaudeServer } = await import("../electron/providers/browse-browser");
  const args = { requested: true, backend: "browse", servers: {}, createServer: (command: string, env: Record<string, string>) => ({ type: "stdio", command, args: ["mcp"], env }), resolveExecutable: () => "/tmp/bin/browse" };
  expect(attachBrowseClaudeServer(args)).toEqual({ browse: { type: "stdio", command: "/tmp/bin/browse", args: ["mcp"], env: { OPENCODE_BROWSER_AUTO_UPDATE: "notify" } } });
  expect(attachBrowseClaudeServer({ ...args, requested: false })).toEqual({});
  expect(attachBrowseClaudeServer({ ...args, backend: "native" })).toEqual({});
  expect(attachBrowseClaudeServer({ ...args, resolveExecutable: () => null })).toEqual({});
  for (const servers of [{ browse: { command: "custom", args: [] } }, { custom: { command: "/tmp/bin/browse", args: ["mcp"] } }]) expect(attachBrowseClaudeServer({ ...args, servers })).toBe(servers);
});
