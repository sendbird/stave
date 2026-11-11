import { describe, expect, test } from "bun:test";
import {
  ClaudeFileRewindArgsSchema,
  ClaudeSessionForkArgsSchema,
  CliSessionCreateSessionArgsSchema,
  ClaudeMcpOauthLoginArgsSchema,
  CursorMcpOauthLoginArgsSchema,
  CodexThreadForkArgsSchema,
  CreatePRArgsSchema,
  EnhancePromptArgsSchema,
  JiraConnectorConfigureArgsSchema,
  JiraConnectorSetCredentialArgsSchema,
  JiraConnectorTestConnectionArgsSchema,
  LoadTaskMessagesArgsSchema,
  LocalMcpApprovalResponseArgsSchema,
  LocalMcpConfigUpdateArgsSchema,
  McpServerConfigMutationApplyArgsSchema,
  McpServerConfigMutationArgsSchema,
  ProjectMemoryDeleteArgsSchema,
  ProjectMemoryRestoreArgsSchema,
  RateLimitsSnapshotArgsSchema,
  ReviewDiffArgsSchema,
  AutomationInformationResourceCreateArgsSchema,
  AutomationProviderTimeoutArgsSchema,
  SetNotificationBadgeArgsSchema,
  ShowNativeNotificationArgsSchema,
  StageFilesArgsSchema,
  SteerTurnArgsSchema,
  SuggestPRDescriptionArgsSchema,
  SuggestTaskNameArgsSchema,
  TerminalCreateSessionArgsSchema,
  TrackerIssueAttachStaveTaskArgsSchema,
  TrackerIssueKickoffArgsSchema,
  TrackerIssueRefArgsSchema,
  TrackerIssuesConfigureArgsSchema,
  TrackerIssuesListArgsSchema,
  TrackerIssuesRefreshArgsSchema,
  TrackerIssuesSurfaceVisibleArgsSchema,
  StreamTurnArgsSchema,
  TryAutoFixLintArgsSchema,
} from "../electron/main/ipc/schemas";
import { parseWorkspaceSnapshot } from "@/lib/task-context/schemas";

describe("provider IPC schemas", () => {
  test("rejects unsupported explicit utility and review providers without restricting the active task provider", () => {
    for (const providerId of ["cursor", "kiro", "opencode"]) {
      expect(
        ReviewDiffArgsSchema.safeParse({ providerId, runtimeOptions: {} })
          .success,
      ).toBe(false);
      expect(
        EnhancePromptArgsSchema.safeParse({
          providerId,
          prompt: "Explain the goal",
        }).success,
      ).toBe(false);
      expect(
        EnhancePromptArgsSchema.safeParse({
          activeProviderId: providerId,
          prompt: "Explain the goal",
        }).success,
      ).toBe(true);
      expect(
        EnhancePromptArgsSchema.safeParse({
          activeProviderId: providerId,
          prompt: "Explain the goal",
          depth: "sharpen",
          exemplars: [
            { source: "a", enhanced: "A", outcome: "kept", at: "1", depth: "sharpen" },
          ],
        }).success,
      ).toBe(true);
      expect(
        EnhancePromptArgsSchema.safeParse({
          activeProviderId: providerId,
          prompt: "Explain the goal",
          depth: "deep",
        }).success,
      ).toBe(false);
    }
    for (const providerId of ["claude-code", "codex"]) {
      expect(
        ReviewDiffArgsSchema.safeParse({ providerId, runtimeOptions: {} })
          .success,
      ).toBe(true);
    }
  });

  test("retired Advisor and Worker runtime options no longer cross the boundary", () => {
    for (const runtimeOptions of [
      { advisorTarget: { providerId: "codex", model: "gpt-5.6-sol" } },
      { workerIntent: { mode: "task-executor", presetId: "scout", workerModel: "auto", workerEffort: "auto" } },
    ]) {
      expect(StreamTurnArgsSchema.safeParse({ providerId: "claude-code", prompt: "x", runtimeOptions }).success).toBe(false);
    }
  });
  test("validates prompt-enhancement requests", () => {
    expect(
      EnhancePromptArgsSchema.safeParse({
        cwd: "/tmp/workspace",
        activeProviderId: "codex",
        prompt: "make this clearer",
      }).success,
    ).toBe(true);
    expect(EnhancePromptArgsSchema.safeParse({ prompt: "   " }).success).toBe(
      false,
    );
    expect(
      EnhancePromptArgsSchema.safeParse({ prompt: "x".repeat(100_001) })
        .success,
    ).toBe(false);
  });

  test("validates Claude MCP OAuth login requests", () => {
    expect(
      ClaudeMcpOauthLoginArgsSchema.safeParse({
        name: "github",
        cwd: "/tmp/workspace",
        timeoutSecs: 600,
        runtimeOptions: {
          claudeBinaryPath: "/tmp/claude",
        },
      }).success,
    ).toBe(true);
    expect(
      ClaudeMcpOauthLoginArgsSchema.safeParse({
        name: "",
        timeoutSecs: 0,
      }).success,
    ).toBe(false);
  });

  test("validates Cursor MCP OAuth login requests", () => {
    expect(
      CursorMcpOauthLoginArgsSchema.safeParse({
        name: "slack",
        cwd: "/tmp/workspace",
        timeoutSecs: 600,
        runtimeOptions: { cursorBinaryPath: "/tmp/agent" },
      }).success,
    ).toBe(true);
    expect(
      CursorMcpOauthLoginArgsSchema.safeParse({ name: "", timeoutSecs: 0 })
        .success,
    ).toBe(false);
  });

  test("validates secret-safe MCP configuration mutations", () => {
    const create = {
      operation: "create",
      cwd: "/tmp/workspace",
      draft: {
        provider: "claude-code",
        scope: "project",
        name: "docs-server",
        transport: "http",
        url: "https://mcp.example.test/api",
        envVars: [],
        bearerTokenEnvVar: "DOCS_TOKEN",
        headerEnvBindings: [{ name: "X-Workspace", envVar: "WORKSPACE_ID" }],
        enabled: true,
      },
    };

    expect(McpServerConfigMutationArgsSchema.safeParse(create).success).toBe(
      true,
    );
    expect(
      McpServerConfigMutationArgsSchema.safeParse({
        ...create,
        installProviders: ["claude-code", "codex", "cursor", "kiro"],
      }).success,
    ).toBe(true);
    expect(
      McpServerConfigMutationArgsSchema.safeParse({
        operation: "share",
        target: {
          provider: "claude-code",
          scope: "user",
          name: "docs-server",
        },
        destination: {
          provider: "cursor",
          scope: "user",
          name: "docs-server",
        },
      }).success,
    ).toBe(true);
    expect(
      McpServerConfigMutationArgsSchema.safeParse({
        ...create,
        draft: { ...create.draft, provider: "cursor", scope: "project" },
      }).success,
    ).toBe(true);
    expect(
      McpServerConfigMutationArgsSchema.safeParse({
        ...create,
        draft: { ...create.draft, provider: "cursor", scope: "local" },
      }).success,
    ).toBe(false);
    expect(
      McpServerConfigMutationArgsSchema.safeParse({
        ...create,
        draft: { ...create.draft, provider: "kiro", scope: "project" },
      }).success,
    ).toBe(true);
    expect(
      McpServerConfigMutationArgsSchema.safeParse({
        ...create,
        draft: { ...create.draft, provider: "kiro", scope: "local" },
      }).success,
    ).toBe(false);
    expect(
      McpServerConfigMutationApplyArgsSchema.safeParse({
        ...create,
        expectedRevision: "revision-1",
      }).success,
    ).toBe(true);
    expect(
      McpServerConfigMutationArgsSchema.safeParse({
        ...create,
        draft: { ...create.draft, provider: "codex", scope: "project" },
      }).success,
    ).toBe(false);
    expect(
      McpServerConfigMutationArgsSchema.safeParse({
        ...create,
        draft: { ...create.draft, bearerTokenEnvVar: "literal secret" },
      }).success,
    ).toBe(false);
  });

  test("accepts the full steer request contract", () => {
    const parsed = SteerTurnArgsSchema.safeParse({
      turnId: "turn-1",
      text: "Also update the tests.",
      enabled: true,
      clientMessageId: "client-steer-1",
    });

    expect(parsed.success).toBe(true);
    expect(
      SteerTurnArgsSchema.safeParse({
        turnId: "turn-1",
        text: "Also update the tests.",
        clientMessageId: "",
      }).success,
    ).toBe(false);
  });

  test("accepts automation Information resource creation", () => {
    expect(
      AutomationInformationResourceCreateArgsSchema.safeParse({
        kind: "figma",
        workspaceId: "ws-default",
        url: "https://www.figma.com/design/file-key/example?node-id=1-2",
        title: "Automation design",
        nodeId: "1:2",
        note: "Use this design as implementation context.",
      }).success,
    ).toBe(true);
  });

  test("accepts an automation provider timeout up to 24 hours", () => {
    expect(
      AutomationProviderTimeoutArgsSchema.safeParse({
        providerTimeoutMs: 86_400_000,
      }).success,
    ).toBe(true);
    expect(
      AutomationProviderTimeoutArgsSchema.safeParse({
        providerTimeoutMs: 86_400_001,
      }).success,
    ).toBe(false);
  });

  test("accepts latest Codex and Claude runtime options", () => {
    const parsed = StreamTurnArgsSchema.safeParse({
      providerId: "codex",
      prompt: "continue",
      runtimeOptions: {
        codexAutoApproveStaveLocalMcpTools: true,
        codexApprovalPolicy: "on-failure",
        claudePromptSuggestions: false,
        claudeForwardSubagentText: true,
        claudeEnableFileCheckpointing: true,
        claudeForkSession: true,
        claudeStrictMcpConfig: true,
        claudeSkills: ["review"],
        claudePluginPaths: ["/tmp/claude-plugin"],
        claudePluginMode: "all",
        claudePluginOverrides: { "eli5@claude-community": false },
        claudeAgentName: "code-reviewer",
        claudeFallbackModel: "claude-sonnet-4-6,claude-haiku-4-5",
        claudeResumeSessionAt: "message-uuid",
        claudeSandboxCredentialFiles: ["/tmp/service-token"],
        claudeSandboxCredentialEnvVars: ["SERVICE_TOKEN"],
        codexWebSearch: "indexed",
        codexAppToolApprovalMode: "writes",
      },
    });

    expect(parsed.success).toBe(true);
  });

  test("validates provider-native branch and rewind boundaries", () => {
    expect(
      ClaudeSessionForkArgsSchema.safeParse({
        sessionId: "claude-session-1",
        upToMessageId: "message-uuid-1",
        cwd: "/tmp/project",
      }).success,
    ).toBe(true);
    expect(
      ClaudeFileRewindArgsSchema.safeParse({
        sessionId: "claude-session-1",
        userMessageId: "message-uuid-1",
        dryRun: true,
        runtimeOptions: {},
      }).success,
    ).toBe(true);
    expect(
      CodexThreadForkArgsSchema.safeParse({
        threadId: "thread-1",
        lastTurnId: "turn-1",
        runtimeOptions: {},
      }).success,
    ).toBe(true);
    expect(
      CodexThreadForkArgsSchema.safeParse({
        threadId: "thread-1",
        lastTurnId: "turn-1",
        beforeTurnId: "turn-2",
        runtimeOptions: {},
      }).success,
    ).toBe(false);
  });



  test("accepts OpenCode turns and their runtime options", () => {
    const parsed = StreamTurnArgsSchema.safeParse({
      providerId: "opencode",
      prompt: "continue",
      runtimeOptions: {
        model: "vercel/zai/glm-5.3",
        opencodeBinaryPath: "/tmp/opencode",
        opencodeEffort: "minimal",
        opencodeApprovalMode: "manual",
        opencodeDenyEdits: true,
        opencodeResumeSessionId: "ses_fixture",
      },
    });
    expect(parsed.success).toBe(true);
    for (const runtimeOptions of [
      { opencodeEffort: "ultra" },
      { opencodeApprovalMode: "guided" },
      { opencodeDenyEdits: "yes" },
    ]) {
      expect(
        StreamTurnArgsSchema.safeParse({ providerId: "opencode", prompt: "x", runtimeOptions })
          .success,
      ).toBe(false);
    }
  });

  test("accepts Claude xhigh effort in runtime options", () => {
    const parsed = StreamTurnArgsSchema.safeParse({
      providerId: "claude-code",
      prompt: "continue",
      runtimeOptions: {
        claudeEffort: "xhigh",
      },
    });

    expect(parsed.success).toBe(true);
  });

  test("accepts Codex max/ultra efforts and legacy minimal in runtime options", () => {
    for (const effort of ["max", "ultra", "minimal"] as const) {
      const parsed = StreamTurnArgsSchema.safeParse({
        providerId: "codex",
        prompt: "continue",
        runtimeOptions: {
          codexReasoningEffort: effort,
        },
      });

      expect(parsed.success).toBe(true);
    }
  });

  test("accepts provider timeout windows up to 24 hours", () => {
    expect(
      StreamTurnArgsSchema.safeParse({
        providerId: "codex",
        prompt: "continue",
        runtimeOptions: {
          providerTimeoutMs: 86_400_000,
        },
      }).success,
    ).toBe(true);

    expect(
      StreamTurnArgsSchema.safeParse({
        providerId: "codex",
        prompt: "continue",
        runtimeOptions: {
          providerTimeoutMs: 86_400_001,
        },
      }).success,
    ).toBe(false);
  });

  test("preserves renderer-side tool metadata needed by assistant trace rendering", () => {
    const parsed = parseWorkspaceSnapshot({
      payload: {
        activeTaskId: "task-1",
        tasks: [
          {
            id: "task-1",
            title: "Task 1",
            provider: "codex",
            updatedAt: "2026-04-02T00:00:00.000Z",
            unread: false,
          },
        ],
        messagesByTask: {
          "task-1": [
            {
              id: "task-1-m-1",
              role: "assistant",
              providerId: "codex",
              model: "gpt-5.4",
              content: "",
              providerBoundary: {
                providerId: "codex",
                kind: "turn",
                nativeId: "turn-1",
              },
              parts: [
                {
                  type: "tool_use",
                  toolName: "Agent",
                  input: '{"description":"Review schemas"}',
                  output: "Done",
                  state: "output-available",
                  elapsedSeconds: 19,
                  progressMessages: ["Reading schemas", "Checking snapshots"],
                  // Saved by a build that still had Worker mode.
                  workerExecution: {
                    providerId: "codex",
                    presetId: "verified-patch",
                    workerModel: "gpt-5.6-terra",
                    workerEffort: "max",
                  },
                },
              ],
            },
          ],
        },
        promptDraftByTask: {},
        providerSessionByTask: {},
        editorTabs: [],
        activeEditorTabId: null,
      },
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.messagesByTask["task-1"]?.[0]?.providerBoundary).toEqual({
      providerId: "codex",
      kind: "turn",
      nativeId: "turn-1",
    });
    expect(parsed?.messagesByTask["task-1"]?.[0]?.parts[0]).toEqual({
      type: "tool_use",
      toolName: "Agent",
      input: '{"description":"Review schemas"}',
      output: "Done",
      state: "output-available",
      elapsedSeconds: 19,
      progressMessages: ["Reading schemas", "Checking snapshots"],
    });
  });

  test("accepts conversation history approval parts that carry tool input", () => {
    const parsed = StreamTurnArgsSchema.safeParse({
      providerId: "claude-code",
      prompt: "continue",
      conversation: {
        target: { providerId: "claude-code" },
        mode: "chat",
        history: [
          {
            role: "user",
            content: "hi",
            parts: [{ type: "text", text: "hi" }],
          },
          {
            role: "assistant",
            content: "done",
            parts: [
              {
                type: "approval",
                toolName: "Bash",
                description: "Run a command",
                input: '{"command":"ls -la"}',
                requestId: "req-1",
                state: "approval-responded",
              },
            ],
          },
        ],
        input: {
          role: "user",
          content: "continue",
          parts: [{ type: "text", text: "continue" }],
        },
        contextParts: [],
      },
    });

    expect(parsed.success).toBe(true);
  });

  test("accepts workspace-scoped PR drafting context", () => {
    expect(
      SuggestPRDescriptionArgsSchema.safeParse({
        cwd: "/tmp/project",
        baseBranch: "main",
        providerId: "codex",
        workspaceContext:
          "Use the active workspace task to explain the intent.",
        runtimeOptions: {
          model: "gpt-5.6-codex",
          codexFileAccess: "read-only",
          codexNetworkAccess: false,
          codexApprovalPolicy: "never",
        },
      }).success,
    ).toBe(true);
    expect(
      SuggestPRDescriptionArgsSchema.safeParse({
        cwd: "/tmp/project",
        providerId: "unknown",
      }).success,
    ).toBe(false);
  });

  test("accepts ready PR creation with optional auto-merge", () => {
    expect(
      CreatePRArgsSchema.safeParse({
        cwd: "/tmp/project",
        title: "fix(pr): align create flow with ship rules",
        body: "## Summary\n- Align the PR flow with the repository ship rules.",
        baseBranch: "main",
        draft: false,
        autoMerge: true,
        mergeMethod: "squash",
      }).success,
    ).toBe(true);
    expect(
      CreatePRArgsSchema.safeParse({
        title: "fix(pr): reject unknown options",
        unsupported: true,
      }).success,
    ).toBe(false);
  });

  test("accepts an explicit file scope for lint auto-fix", () => {
    expect(
      TryAutoFixLintArgsSchema.safeParse({
        cwd: "/tmp/project",
        paths: ["src/components/TopBarOpenPR.tsx", "src/lib/pr-status.ts"],
      }).success,
    ).toBe(true);
    expect(
      TryAutoFixLintArgsSchema.safeParse({
        paths: [""],
      }).success,
    ).toBe(false);
  });

  test("accepts a non-empty batch staging scope", () => {
    expect(
      StageFilesArgsSchema.safeParse({
        cwd: "/tmp/project",
        paths: ["src/a.ts", "src/b.ts"],
      }).success,
    ).toBe(true);
    expect(StageFilesArgsSchema.safeParse({ paths: [] }).success).toBe(false);
  });

  test("accepts strict pre-PR review requests", () => {
    expect(
      ReviewDiffArgsSchema.safeParse({
        cwd: "/tmp/project",
        baseBranch: "main",
        headBranch: "feature/review",
        providerId: "codex",
        model: "gpt-5-codex",
        runtimeOptions: {
          model: "gpt-5-codex",
          codexApprovalPolicy: "never",
          codexBinaryPath: "/tmp/codex",
          codexFileAccess: "read-only",
          codexNetworkAccess: false,
          codexReasoningEffort: "medium",
          codexWebSearch: "disabled",
        },
      }).success,
    ).toBe(true);
    expect(
      ReviewDiffArgsSchema.safeParse({
        cwd: "/tmp/project",
        providerId: "openai",
      }).success,
    ).toBe(false);
    expect(
      ReviewDiffArgsSchema.safeParse({
        cwd: "/tmp/project",
        extra: true,
      }).success,
    ).toBe(false);
  });

  test("accepts the intent-guard fingerprint gate", () => {
    expect(
      ReviewDiffArgsSchema.safeParse({
        cwd: "/tmp/project",
        providerId: "claude-code",
        mode: "intent",
        intentContext: "Ship the settings dialog",
        intentFingerprintGate: true,
        runtimeOptions: { model: "claude-haiku-4-5" },
      }).success,
    ).toBe(true);
    expect(
      ReviewDiffArgsSchema.safeParse({
        cwd: "/tmp/project",
        intentFingerprintGate: "yes",
        runtimeOptions: {},
      }).success,
    ).toBe(false);
  });

  test("accepts Background AI lane overrides on utility requests", () => {
    expect(
      SuggestTaskNameArgsSchema.safeParse({
        prompt: "fix the terminal",
        utilityProviderId: "claude-code",
        utilityModel: "claude-haiku-4-5",
        utilityMaxProviderAttempts: 2,
      }).success,
    ).toBe(true);
    // The fan-out cap must stay a small integer; an unbounded value would
    // reinstate the very behavior the cap exists to prevent.
    expect(
      SuggestTaskNameArgsSchema.safeParse({
        prompt: "fix the terminal",
        utilityMaxProviderAttempts: 99,
      }).success,
    ).toBe(false);
    expect(
      SuggestTaskNameArgsSchema.safeParse({
        prompt: "fix the terminal",
        utilityMaxProviderAttempts: 0,
      }).success,
    ).toBe(false);
  });

  test("accepts terminal session creation args with workspace metadata", () => {
    expect(
      TerminalCreateSessionArgsSchema.safeParse({
        workspaceId: "workspace-1",
        workspacePath: "/tmp/project",
        taskId: null,
        taskTitle: null,
        terminalTabId: "terminal-1",
        cwd: "/tmp/project",
        cols: 120,
        rows: 40,
        deliveryMode: "push",
      }).success,
    ).toBe(true);
    expect(
      TerminalCreateSessionArgsSchema.safeParse({
        workspaceId: "workspace-1",
        workspacePath: "/tmp/project",
        taskId: null,
        taskTitle: null,
        terminalTabId: "terminal-1",
        cwd: "",
      }).success,
    ).toBe(false);
  });

  test("accepts CLI session creation args with provider and context metadata", () => {
    expect(
      CliSessionCreateSessionArgsSchema.safeParse({
        workspaceId: "workspace-1",
        workspacePath: "/tmp/project",
        cliSessionTabId: "cli-0",
        providerId: "claude-code",
        contextMode: "workspace",
        nativeSessionId: "claude-session-1",
        taskId: null,
        taskTitle: null,
        cwd: "/tmp/project",
        runtimeOptions: {
          claudeBinaryPath: "/tmp/claude",
        },
      }).success,
    ).toBe(true);
    expect(
      CliSessionCreateSessionArgsSchema.safeParse({
        workspaceId: "workspace-1",
        workspacePath: "/tmp/project",
        cliSessionTabId: "cli-1",
        providerId: "codex",
        contextMode: "active-task",
        nativeSessionId: "codex-session-1",
        taskId: "task-1",
        taskTitle: "Task 1",
        cwd: "/tmp/project",
        cols: 120,
        rows: 40,
        deliveryMode: "push",
        runtimeOptions: {
          codexBinaryPath: "/tmp/codex",
        },
      }).success,
    ).toBe(true);
    expect(
      CliSessionCreateSessionArgsSchema.safeParse({
        workspaceId: "workspace-1",
        workspacePath: "/tmp/project",
        cliSessionTabId: "cli-2",
        providerId: "cursor",
        contextMode: "workspace",
        taskId: null,
        taskTitle: null,
        cwd: "/tmp/project",
        runtimeOptions: {
          cursorBinaryPath: "/tmp/agent",
        },
      }).success,
    ).toBe(true);
    expect(
      CliSessionCreateSessionArgsSchema.safeParse({
        workspaceId: "workspace-1",
        workspacePath: "/tmp/project",
        cliSessionTabId: "cli-3",
        providerId: "kiro",
        contextMode: "workspace",
        nativeSessionId: "kiro-session-1",
        taskId: null,
        taskTitle: null,
        cwd: "/tmp/project",
        runtimeOptions: {
          kiroBinaryPath: "/tmp/kiro-cli",
        },
      }).success,
    ).toBe(true);
    expect(
      CliSessionCreateSessionArgsSchema.safeParse({
        workspaceId: "workspace-1",
        workspacePath: "/tmp/project",
        cliSessionTabId: "cli-4",
        providerId: "opencode",
        contextMode: "workspace",
        nativeSessionId: "ses_fixture",
        taskId: null,
        taskTitle: null,
        cwd: "/tmp/project",
        runtimeOptions: {
          opencodeBinaryPath: "/tmp/opencode",
        },
      }).success,
    ).toBe(true);
    expect(
      CliSessionCreateSessionArgsSchema.safeParse({
        workspaceId: "workspace-1",
        workspacePath: "/tmp/project",
        cliSessionTabId: "cli-1",
        providerId: "stave",
        contextMode: "workspace",
        taskId: null,
        taskTitle: null,
        cwd: "/tmp/project",
      }).success,
    ).toBe(false);
  });

  test("validates native notification and dock badge payloads", () => {
    expect(
      ShowNativeNotificationArgsSchema.safeParse({
        notificationId: "notification-1",
        title: "Task completed",
        body: "The provider turn finished.",
      }).success,
    ).toBe(true);
    expect(
      ShowNativeNotificationArgsSchema.safeParse({
        notificationId: "notification-1",
        title: "Task completed",
        body: "The provider turn finished.",
        unexpected: true,
      }).success,
    ).toBe(false);
    expect(SetNotificationBadgeArgsSchema.safeParse({ count: 3 }).success).toBe(
      true,
    );
    expect(
      SetNotificationBadgeArgsSchema.safeParse({ count: -1 }).success,
    ).toBe(false);
  });

  test("accepts Claude Code auto-registration in local MCP config updates", () => {
    expect(
      LocalMcpConfigUpdateArgsSchema.safeParse({
        enabled: true,
        claudeCodeAutoRegister: false,
        codexAutoRegister: false,
      }).success,
    ).toBe(true);
    expect(
      LocalMcpConfigUpdateArgsSchema.safeParse({
        claudeCodeAutoRegister: "off",
      }).success,
    ).toBe(false);
    expect(
      LocalMcpConfigUpdateArgsSchema.safeParse({
        codexAutoRegister: "off",
      }).success,
    ).toBe(false);
  });

  test("an approval answered through the host may say a Stave rule answered it, never claim a person", () => {
    const answer = { workspaceId: "ws", taskId: "task", requestId: "request", approved: true };
    expect(LocalMcpApprovalResponseArgsSchema.safeParse(answer).success).toBe(true);
    expect(LocalMcpApprovalResponseArgsSchema.safeParse({ ...answer, decidedBy: { source: "rule", reason: "trusted-tool" } }).success).toBe(true);
    expect(LocalMcpApprovalResponseArgsSchema.safeParse({ ...answer, decidedBy: { source: "user", reason: "trusted-tool" } }).success).toBe(false);
    expect(LocalMcpApprovalResponseArgsSchema.safeParse({ ...answer, decidedBy: { source: "rule", reason: "anything" } }).success).toBe(false);
  });
});

/**
 * A kickoff payload that satisfies every field, so each test below can change
 * exactly the one thing it is about.
 */
function kickoffArgs(overrides: Record<string, unknown> = {}) {
  return {
    source: "crane",
    taskRef: "CRN-42",
    repositoryPath: "/tmp/project",
    workspace: { strategy: "new", branchName: "tracker/crn-42" },
    runtime: {
      provider: "claude-code",
      model: "claude-sonnet-4",
      providerTimeoutMs: 600_000,
      claudePermissionMode: "default",
      claudeSandboxEnabled: true,
      claudeAllowUnsandboxedCommands: false,
      claudeAllowDangerouslySkipPermissions: false,
      claudeEffort: "medium",
    },
    instruction: "Fix the failing login redirect.",
    startMode: "run",
    craneWriteBack: false,
    ...overrides,
  };
}

describe("tracker issue IPC schemas", () => {
  test("round-trips the tracker list, refresh, detail and surface arguments", () => {
    expect(TrackerIssuesListArgsSchema.safeParse({}).success).toBe(true);
    expect(
      TrackerIssuesListArgsSchema.safeParse({ source: "jira" }).success,
    ).toBe(true);
    expect(
      TrackerIssuesListArgsSchema.safeParse({ source: "unknown" }).success,
    ).toBe(false);

    expect(TrackerIssuesRefreshArgsSchema.safeParse({}).success).toBe(true);
    expect(
      TrackerIssuesRefreshArgsSchema.safeParse({ source: "crane" }).success,
    ).toBe(true);

    expect(
      TrackerIssueRefArgsSchema.safeParse({ source: "crane", taskRef: "CRN-42" })
        .success,
    ).toBe(true);
    expect(
      TrackerIssueRefArgsSchema.safeParse({ source: "crane", taskRef: "" })
        .success,
    ).toBe(false);

    expect(
      TrackerIssuesSurfaceVisibleArgsSchema.safeParse({ visible: true }).success,
    ).toBe(true);
    expect(
      TrackerIssuesSurfaceVisibleArgsSchema.safeParse({ visible: "yes" })
        .success,
    ).toBe(false);

    expect(
      TrackerIssueAttachStaveTaskArgsSchema.safeParse({
        kickoffId: "kickoff-1",
        taskId: "task-1",
      }).success,
    ).toBe(true);
    expect(
      TrackerIssueAttachStaveTaskArgsSchema.safeParse({ kickoffId: "kickoff-1" })
        .success,
    ).toBe(false);
  });

  test("round-trips tracker issue settings", () => {
    const parsed = TrackerIssuesConfigureArgsSchema.safeParse({
      defaultView: "assigned-open",
      refreshIntervalSeconds: 300,
      defaultKickoffStartMode: "run",
    });
    expect(parsed.success).toBe(true);
    expect(
      TrackerIssuesConfigureArgsSchema.safeParse({
        defaultView: "assigned-open",
        refreshIntervalSeconds: 5,
        defaultKickoffStartMode: "run",
      }).success,
    ).toBe(false);
  });

  test("accepts a kickoff and rejects an impossible write-back", () => {
    expect(TrackerIssueKickoffArgsSchema.safeParse(kickoffArgs()).success).toBe(
      true,
    );
    // The only shape write-back can honour: a Crane ticket that starts now.
    expect(
      TrackerIssueKickoffArgsSchema.safeParse(
        kickoffArgs({ craneWriteBack: true }),
      ).success,
    ).toBe(true);
    expect(
      TrackerIssueKickoffArgsSchema.safeParse(
        kickoffArgs({ source: "jira", craneWriteBack: true }),
      ).success,
    ).toBe(false);
    expect(
      TrackerIssueKickoffArgsSchema.safeParse(
        kickoffArgs({ startMode: "stage", craneWriteBack: true }),
      ).success,
    ).toBe(false);
    // A staged prompt without write-back is still a valid request.
    expect(
      TrackerIssueKickoffArgsSchema.safeParse(
        kickoffArgs({ startMode: "stage" }),
      ).success,
    ).toBe(true);
  });

  test("rejects an empty or oversize kickoff instruction", () => {
    expect(
      TrackerIssueKickoffArgsSchema.safeParse(
        kickoffArgs({ instruction: "   " }),
      ).success,
    ).toBe(false);
    expect(
      TrackerIssueKickoffArgsSchema.safeParse(
        kickoffArgs({ instruction: "x".repeat(4_001) }),
      ).success,
    ).toBe(false);
  });
});

describe("Jira connector IPC schemas", () => {
  test("round-trips connector settings and normalizes the site URL", () => {
    const parsed = JiraConnectorConfigureArgsSchema.safeParse({
      enabled: true,
      siteUrl: "https://example.atlassian.net/",
      authMode: "cloud-api-token",
      jql: "assignee = currentUser()",
      maxResults: 25,
      repositoryMappings: [
        { jiraProjectKey: "PLAT", staveProjectPath: "/tmp/project" },
      ],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.siteUrl).toBe(
      "https://example.atlassian.net",
    );
    // Credentials must not ride along with the settings document.
    expect(
      JiraConnectorConfigureArgsSchema.safeParse({
        enabled: true,
        siteUrl: "https://example.atlassian.net",
        authMode: "cloud-api-token",
        jql: "assignee = currentUser()",
        maxResults: 25,
        repositoryMappings: [],
        token: "secret-token",
      }).success,
    ).toBe(false);
    expect(
      JiraConnectorConfigureArgsSchema.safeParse({
        enabled: true,
        siteUrl: "http://example.atlassian.net",
        authMode: "cloud-api-token",
        jql: "",
        maxResults: 25,
        repositoryMappings: [],
      }).success,
    ).toBe(false);
  });

  test("round-trips the credential and connection-test arguments", () => {
    expect(
      JiraConnectorSetCredentialArgsSchema.safeParse({
        email: "user@example.com",
        token: "api-token",
      }).success,
    ).toBe(true);
    expect(
      JiraConnectorSetCredentialArgsSchema.safeParse({
        email: "user@example.com",
        token: "",
      }).success,
    ).toBe(false);
    expect(JiraConnectorTestConnectionArgsSchema.safeParse({}).success).toBe(
      true,
    );
    expect(
      JiraConnectorTestConnectionArgsSchema.safeParse({ force: true }).success,
    ).toBe(false);
  });
});

describe("rate-limits snapshot IPC schema", () => {
  test("accepts the provider filter and both force reasons", () => {
    expect(RateLimitsSnapshotArgsSchema.safeParse({}).success).toBe(true);
    expect(
      RateLimitsSnapshotArgsSchema.safeParse({
        providers: ["claude-code"],
        force: true,
        reason: "manual",
      }).success,
    ).toBe(true);
    expect(
      RateLimitsSnapshotArgsSchema.safeParse({
        force: true,
        reason: "dispatch-guard",
      }).success,
    ).toBe(true);
  });

  test("rejects an unknown reason and an empty provider filter", () => {
    // An unrecognised reason must not silently fall back to the floored path:
    // that would quietly weaken the pre-send limit check.
    expect(
      RateLimitsSnapshotArgsSchema.safeParse({ force: true, reason: "poll" })
        .success,
    ).toBe(false);
    expect(
      RateLimitsSnapshotArgsSchema.safeParse({ providers: [] }).success,
    ).toBe(false);
    expect(
      RateLimitsSnapshotArgsSchema.safeParse({ providers: ["nope"] }).success,
    ).toBe(false);
  });
});

describe("repository memory restore IPC schema", () => {
  test("restoring needs the memory id and the repository it must belong to", () => {
    expect(
      ProjectMemoryRestoreArgsSchema.safeParse({
        id: "mem-1",
        repositoryPath: "/tmp/stave-memory/project-p",
      }).success,
    ).toBe(true);
    // Forgetting stays id-only; restoring is scoped, so another repository's
    // tombstone cannot be brought back by id alone.
    expect(ProjectMemoryDeleteArgsSchema.safeParse({ id: "mem-1" }).success).toBe(true);
    expect(ProjectMemoryRestoreArgsSchema.safeParse({ id: "mem-1" }).success).toBe(false);
  });

  test("rejects an empty id, a blank repository and extra fields", () => {
    expect(
      ProjectMemoryRestoreArgsSchema.safeParse({ id: "", repositoryPath: "/tmp/p" }).success,
    ).toBe(false);
    expect(
      ProjectMemoryRestoreArgsSchema.safeParse({ id: "mem-1", repositoryPath: "   " }).success,
    ).toBe(false);
    expect(
      ProjectMemoryRestoreArgsSchema.safeParse({
        id: "mem-1",
        repositoryPath: "/tmp/p",
        deletedAt: null,
      }).success,
    ).toBe(false);
  });
});

test("task message pages accept the replay-text projection and reject the retired byte cap", () => {
  const query = { workspaceId: "workspace", taskId: "task", messageId: "anchor", limit: 1 };
  expect(LoadTaskMessagesArgsSchema.parse(query)).toEqual(query);
  expect(LoadTaskMessagesArgsSchema.parse({ ...query, projection: "replay-text" }).projection).toBe("replay-text");
  expect(LoadTaskMessagesArgsSchema.safeParse({ ...query, projection: "unknown" }).success).toBe(false);
  expect(LoadTaskMessagesArgsSchema.safeParse({ ...query, maxPayloadBytes: 65_536 }).success).toBe(false);
});

test("browser backend crosses IPC with a strict enum and status has no arguments", async () => {
  const { BrowseStatusArgsSchema } = await import("../electron/main/ipc/schemas");
  expect(BrowseStatusArgsSchema.safeParse({}).success).toBe(true);
  expect(BrowseStatusArgsSchema.safeParse({ command: "install" }).success).toBe(false);
  for (const backend of ["browse", "native"]) expect(StreamTurnArgsSchema.safeParse({ providerId: "codex", prompt: "@web", runtimeOptions: { providerBrowserBackend: backend } }).success).toBe(true);
  expect(StreamTurnArgsSchema.safeParse({ providerId: "codex", prompt: "@web", runtimeOptions: { providerBrowserBackend: "other" } }).success).toBe(false);
});
