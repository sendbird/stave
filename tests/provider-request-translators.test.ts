import { describe, expect, test } from "bun:test";
import {
  buildProviderTurnPrompt,
  buildProviderTurnPromptWithHistoryReplay,
  filterPromptRetrievedContext,
  resolveProviderResumeSessionId,
  selectHistoryForProviderPrompt,
} from "@/lib/providers/provider-request-translators";
import { BOUNDED_HISTORY_MAX_CHARS, planBoundedHistory } from "@/lib/providers/bounded-history";
import type { CanonicalConversationRequest, ProviderId } from "@/lib/providers/provider.types";

function createConversation(
  overrides: Partial<CanonicalConversationRequest> = {},
): CanonicalConversationRequest {
  return {
    target: {
      providerId: "codex",
      model: "gpt-5.4",
    },
    mode: "chat",
    history: [
      {
        role: "user",
        providerId: "user",
        model: "user",
        content: "Summarize the current repo status.",
        parts: [{ type: "text", text: "Summarize the current repo status." }],
      },
    ],
    input: {
      role: "user",
      providerId: "user",
      model: "user",
      content: "Continue with the runtime refactor.",
      parts: [{ type: "text", text: "Continue with the runtime refactor." }],
    },
    contextParts: [],
    ...overrides,
  };
}

describe("provider request translators", () => {
  test("builds provider prompts from canonical conversation state", () => {
    const prompt = buildProviderTurnPrompt({
      providerId: "codex",
      prompt: "fallback prompt",
      conversation: createConversation(),
    });

    expect(prompt).toContain("[Task Shared Context]");
    expect(prompt).toContain("user: Summarize the current repo status.");
    expect(prompt).toContain("[Current User Input]");
    expect(prompt).toContain("Continue with the runtime refactor.");
  });

  test("builds ACP text from the same canonical conversation contract", () => {
    for (const providerId of ["cursor", "kiro"] as const) {
      const prompt = buildProviderTurnPrompt({
        providerId,
        prompt: "fallback prompt",
        conversation: createConversation({
          target: { providerId, model: "auto" },
        }),
      });

      expect(prompt).toContain("[Task Shared Context]");
      expect(prompt).toContain("user: Summarize the current repo status.");
      expect(prompt).toContain("Continue with the runtime refactor.");
    }
  });

  test("omits inline image data when the provider receives native images", () => {
    const prompt = buildProviderTurnPrompt({
      providerId: "codex",
      prompt: "fallback prompt",
      includeImageData: false,
      conversation: createConversation({
        contextParts: [
          {
            type: "image_context",
            dataUrl: "data:image/png;base64,must-not-be-text",
            label: "clipboard.png",
            mimeType: "image/png",
          },
        ],
      }),
    });

    expect(prompt).toContain("[Image Attachment]");
    expect(prompt).toContain("label: clipboard.png");
    expect(prompt).not.toContain("must-not-be-text");
  });

  test("preserves provider-native slash commands as raw provider input", () => {
    const conversation = createConversation({
      input: {
        role: "user",
        providerId: "user",
        model: "user",
        content: "  /goal Finish the migration and keep tests green",
        parts: [
          {
            type: "text",
            text: "  /goal Finish the migration and keep tests green",
          },
        ],
      },
      contextParts: [
        {
          type: "retrieved_context",
          sourceId: "stave:test-retrieved-context",
          title: "Retrieved context",
          content: "Repo map context",
        },
      ],
    });

    expect(
      buildProviderTurnPrompt({
        providerId: "codex",
        prompt: "fallback prompt",
        conversation,
      }),
    ).toBe("/goal Finish the migration and keep tests green");
    expect(
      buildProviderTurnPrompt({
        providerId: "claude-code",
        prompt: "fallback prompt",
        conversation: {
          ...conversation,
          target: {
            providerId: "claude-code",
            model: "claude-sonnet-4-6",
          },
        },
      }),
    ).toBe("/goal Finish the migration and keep tests green");
  });

  test("marks skill-only invocations explicitly in provider prompts", () => {
    const prompt = buildProviderTurnPrompt({
      providerId: "claude-code",
      prompt: "",
      conversation: createConversation({
        target: {
          providerId: "claude-code",
          model: "claude-sonnet-4-6",
        },
        input: {
          role: "user",
          providerId: "user",
          model: "user",
          content: "",
          parts: [],
        },
        contextParts: [
          {
            type: "skill_context",
            skills: [
              {
                id: "local:shared:stave-release",
                slug: "stave-release",
                name: "stave-release",
                description: "Prepare a release PR.",
                scope: "local",
                provider: "shared",
                path: "/tmp/stave-release/SKILL.md",
                invocationToken: "$stave-release",
                instructions:
                  "Use this skill to create a versioned release PR for the Stave repository.",
              },
            ],
          },
        ],
      }),
    });

    expect(prompt).toContain("[Activated Skills]");
    expect(prompt).toContain("[Current User Input]");
    expect(prompt).toContain("(none)");
    expect(prompt).toContain("[Skill Invocation]");
    expect(prompt).toContain("Follow the activated skill instructions.");
  });

  test("omits replayed history when the canonical request carries a resume conversation id", () => {
    const prompt = buildProviderTurnPrompt({
      providerId: "claude-code",
      prompt: "fallback prompt",
      conversation: createConversation({
        target: {
          providerId: "claude-code",
          model: "claude-sonnet-4-6",
        },
        resume: {
          nativeSessionId: "session_123",
        },
      }),
    });

    expect(prompt).not.toContain("[Task Shared Context]");
    expect(prompt).not.toContain("workspacePlanDirectory:");
    expect(prompt).not.toContain("handoffConvention:");
    expect(prompt).toContain("[Current User Input]");
  });

  test("injects only messages after the cursor when returning to a stale provider session", () => {
    const conversation = createConversation({
      history: [
        {
          messageId: "claude-last",
          role: "assistant",
          providerId: "claude-code",
          content: "Claude completed its prior turn.",
          parts: [],
        },
        {
          messageId: "codex-user",
          role: "user",
          providerId: "user",
          content: "Continue with Codex.",
          parts: [],
        },
        {
          messageId: "codex-last",
          role: "assistant",
          providerId: "codex",
          content: "Codex changed the implementation.",
          parts: [],
        },
      ],
      resume: {
        nativeSessionId: "claude-session",
        syncedThroughMessageId: "claude-last",
      },
    });

    const selected = selectHistoryForProviderPrompt({
      conversation,
      activeResumeSessionId: "claude-session",
    });
    expect(selected.map((message) => message.messageId)).toEqual([
      "codex-user",
      "codex-last",
    ]);

    const prompt = buildProviderTurnPrompt({
      providerId: "claude-code",
      prompt: "fallback prompt",
      conversation,
      activeResumeSessionId: "claude-session",
    });
    expect(prompt).not.toContain("Claude completed its prior turn.");
    expect(prompt).toContain("Codex changed the implementation.");
  });

  test("falls back to full history when the runtime starts a fresh session", () => {
    const conversation = createConversation({
      resume: {
        nativeSessionId: "stale-session",
        syncedThroughMessageId: "missing-cursor",
      },
    });

    expect(
      selectHistoryForProviderPrompt({
        conversation,
        activeResumeSessionId: null,
      }),
    ).toEqual(conversation.history);

    const prompt = buildProviderTurnPrompt({
      providerId: "codex",
      prompt: "fallback prompt",
      conversation,
      activeResumeSessionId: null,
    });
    expect(prompt).toContain("Summarize the current repo status.");
  });

  test("falls back to full history when the cursor is not in the loaded transcript", () => {
    const conversation = createConversation({
      resume: {
        nativeSessionId: "thread-1",
        syncedThroughMessageId: "trimmed-message",
      },
    });

    expect(
      selectHistoryForProviderPrompt({
        conversation,
        activeResumeSessionId: "thread-1",
      }),
    ).toEqual(conversation.history);
  });

  test("preserves Codex resume when the task stays on the same Codex model", () => {
    const conversation = createConversation({
      history: [
        {
          role: "assistant",
          providerId: "codex",
          model: "gpt-5.4",
          content: "Patched the runtime.",
          parts: [{ type: "text", text: "Patched the runtime." }],
        },
      ],
      resume: {
        nativeSessionId: "thread_456",
      },
    });

    const prompt = buildProviderTurnPrompt({
      providerId: "codex",
      prompt: "fallback prompt",
      conversation,
    });

    expect(prompt).not.toContain("[Task Shared Context]");
    expect(resolveProviderResumeSessionId({ conversation })).toBe("thread_456");
  });

  test("reads resume ids from canonical conversation metadata", () => {
    const conversation = createConversation({
      resume: {
        nativeSessionId: "thread_456",
      },
    });

    expect(resolveProviderResumeSessionId({ conversation })).toBe("thread_456");
    expect(
      resolveProviderResumeSessionId({
        conversation,
        fallbackResumeId: "thread_override",
      }),
    ).toBe("thread_override");
  });

  test("can omit MCP-only retrieved context from the rendered prompt", () => {
    const conversation = createConversation({
      contextParts: [
        {
          type: "retrieved_context",
          sourceId: "stave:current-task-awareness",
          title: "Current Stave Task Context",
          content: "MCP-scoped task context",
        },
        {
          type: "retrieved_context",
          sourceId: "stave:test-retrieved-context",
          title: "Retrieved context",
          content: "Repo map context",
        },
      ],
    });

    const filtered = filterPromptRetrievedContext({
      conversation,
      excludedSourceIds: ["stave:current-task-awareness"],
    });
    const prompt = buildProviderTurnPrompt({
      providerId: "codex",
      prompt: "fallback prompt",
      conversation: filtered,
    });

    expect(prompt).not.toContain("MCP-scoped task context");
    expect(prompt).toContain("Repo map context");
  });
});

describe("history replay measurement", () => {
  // Forty Claude-era messages of ~900 characters: far over the replay budget.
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
  const sharedContextBlock = (prompt: string) => {
    const start = prompt.indexOf("[Task Shared Context]\n\n");
    if (start === -1) return null;
    const body = prompt.slice(start + "[Task Shared Context]\n\n".length);
    return body.slice(0, body.indexOf("\n\n[Current User Input]"));
  };

  test("a switched-to provider starting fresh records exactly the history its request re-sent", () => {
    const conversation = createConversation({ history: claudeHistory });
    const { prompt, historyReplay } = buildProviderTurnPromptWithHistoryReplay({
      providerId: "codex",
      prompt: "fallback prompt",
      conversation,
      activeResumeSessionId: null,
    });
    const block = sharedContextBlock(prompt);
    const plan = planBoundedHistory({
      messages: claudeHistory.map((message) => ({ role: message.role, text: message.content })),
    });

    expect(plan.overflowed).toBe(true);
    expect(block).toBe(plan.text);
    expect(historyReplay.replayedHistoryChars).toBe(block!.length);
    expect(historyReplay.replayedHistoryChars).toBeLessThanOrEqual(BOUNDED_HISTORY_MAX_CHARS);
    expect(historyReplay.omittedHistoryMessages).toBe(plan.omittedMessages);
    expect(historyReplay.omittedHistoryMessages).toBeGreaterThan(0);
    // Every message the request carries is one the plan kept; the rest were omitted.
    const carried = claudeHistory.filter((message) => block!.includes(`message ${message.content.split(" ")[1]} `));
    expect(carried.length).toBe(claudeHistory.length - historyReplay.omittedHistoryMessages);
  });

  test("a resumed session that is already in sync re-sends nothing and records zero for both", () => {
    const conversation = createConversation({
      history: claudeHistory,
      resume: { nativeSessionId: "thread-1", syncedThroughMessageId: "message-39" },
    });
    const { prompt, historyReplay } = buildProviderTurnPromptWithHistoryReplay({
      providerId: "codex",
      prompt: "fallback prompt",
      conversation,
      activeResumeSessionId: "thread-1",
    });

    expect(sharedContextBlock(prompt)).toBeNull();
    expect(historyReplay).toEqual({ replayedHistoryChars: 0, omittedHistoryMessages: 0 });
  });

  test("an empty history placeholder and a native slash command are not counted as re-sent history", () => {
    const empty = buildProviderTurnPromptWithHistoryReplay({
      providerId: "claude-code",
      prompt: "fallback prompt",
      conversation: createConversation({ history: [] }),
    });
    expect(sharedContextBlock(empty.prompt)).toBe("(no prior messages)");
    expect(empty.historyReplay).toEqual({ replayedHistoryChars: 0, omittedHistoryMessages: 0 });

    const slash = buildProviderTurnPromptWithHistoryReplay({
      providerId: "claude-code",
      prompt: "/compact",
      conversation: createConversation({
        history: claudeHistory,
        input: { role: "user", providerId: "user", model: "user", content: "/compact", parts: [{ type: "text", text: "/compact" }] },
      }),
    });
    expect(slash.prompt).toBe("/compact");
    expect(slash.historyReplay).toEqual({ replayedHistoryChars: 0, omittedHistoryMessages: 0 });
  });

  test.each(["claude-code", "codex"] as const)("unchanged replay branches send the exact prompt for %s", (providerId) => {
    const other = providerId === "codex" ? "claude-code" : "codex";
    const history: CanonicalConversationRequest["history"] = [
      { messageId: "old", role: "user", providerId: "user", model: "user", content: "Original request.", parts: [] },
      { messageId: "cursor", role: "assistant", providerId, model: "test", content: "Original reply.", parts: [] },
      { messageId: "new", role: "assistant", providerId: other, model: "test", content: "Intervening reply.", parts: [] },
    ];
    const input = "Continue.";
    const request = (args: {
      syncedThroughMessageId?: string;
      activeResumeSessionId?: string | null;
      history?: CanonicalConversationRequest["history"];
      input?: string;
    }) => buildProviderTurnPrompt({
      providerId, prompt: input, activeResumeSessionId: args.activeResumeSessionId === undefined ? "saved" : args.activeResumeSessionId,
      conversation: createConversation({
        target: { providerId }, history: args.history ?? history,
        input: { role: "user", providerId: "user", model: "user", content: args.input ?? input, parts: [] },
        resume: { nativeSessionId: "saved", syncedThroughMessageId: args.syncedThroughMessageId },
      }),
    });
    const current = "[Current User Input]\n\nContinue.";
    const replay = (body: string) => `[Task Shared Context]\n\n${body}\n\n${current}`;
    const all = replay("user: Original request.\nassistant: Original reply.\nassistant: Intervening reply.");
    expect(request({ syncedThroughMessageId: "cursor" })).toBe(replay("assistant: Intervening reply."));
    expect(request({ history: history.slice(0, 2) })).toBe(current);
    expect(request({})).toBe(all);
    expect(request({ syncedThroughMessageId: "deleted-by-rewind" })).toBe(all);
    expect(request({ syncedThroughMessageId: "cursor", activeResumeSessionId: null })).toBe(all);
    expect(request({ syncedThroughMessageId: "cursor", input: "/compact keep the schema" })).toBe("/compact keep the schema");
  });

  test("measuring never changes the outgoing request", () => {
    const conversations = [
      createConversation(),
      createConversation({ history: claudeHistory }),
      createConversation({ history: claudeHistory, resume: { nativeSessionId: "s1" } }),
      createConversation({ history: claudeHistory, resume: { nativeSessionId: "s1", syncedThroughMessageId: "message-20" } }),
      createConversation({ history: [] }),
    ];
    const providers: ProviderId[] = ["claude-code", "codex", "cursor", "kiro", "opencode"];
    for (const conversation of conversations) {
      for (const providerId of providers) {
        for (const activeResumeSessionId of [undefined, null, "s1", "other"]) {
          const args = { providerId, prompt: "fallback prompt", conversation, activeResumeSessionId };
          expect(buildProviderTurnPromptWithHistoryReplay(args).prompt).toBe(buildProviderTurnPrompt(args));
        }
      }
    }
  });
});
