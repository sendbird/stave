import { REPLY_LANGUAGE_RULE } from "../src/lib/supervision/reply-language";
import { describe, expect, test } from "bun:test";
import {
  applyCodexRuntimeCapabilityDowngrades,
  buildCodexConfigOverrides,
  buildCodexMcpDisableConfigOverrides,
  buildCodexSecondaryServerRequestDenial,
  buildSandboxPolicy,
  buildCodexThreadResumeParams,
  buildCodexThreadStartParams,
  buildCodexTurnStartParams,
  buildCodexUnattendedAutomationMcpOverrides,
  CODEX_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS,
  createCodexAppServerElicitationPauseController,
  describeJsonRpcLinePrefix,
  formatCodexAppServerErrorMessage,
  formatCodexGoal,
  mapCodexElicitationToApproval,
  mapCodexElicitationToUserInput,
  mapCodexHookNotificationToBridgeEvent,
  parseCodexGoalSlashCommand,
  resolveCodexApprovalDecisionTimeoutMs,
  resolveCodexChatgptAuthTokensRefreshResponse,
  runCodexGoalSlashCommand,
  shouldAutoApproveStaveLocalMcpElicitation,
  summarizeCodexAppServerDebugMessage,
  toCodexConfigLayerDisplayValue,
} from "../electron/providers/codex-app-server-runtime";
import {
  buildCodexFileChangeToolEvent,
  collectCodexFileChangePaths,
  emitCodexFileChangeEvents,
} from "../electron/providers/codex-file-change-mapping";
import {
  parseCodexMcpRuntimeNotification,
  resolveCodexMcpOauthAuthorizationUrl,
} from "../electron/providers/codex-mcp-management";
import { resolveProviderRuntimeCapabilities } from "../src/lib/providers/runtime-capabilities";
import type { ProviderRuntimeOptions } from "../src/lib/providers/provider.types";
import { buildCodexTurnSteerParams } from "../electron/providers/codex-app-server-steer";
import { mapCodexThreadForkResponse } from "../electron/providers/codex-thread-actions";
import {
  buildCodexDeveloperInstructions,
  buildCodexNativeBrowserTurnConfigOverrides,
  buildCodexInstructionProfileKey,
  buildCodexThreadKey,
  CODEX_INSTRUCTION_REFRESH_HEADER,
  CODEX_STAVE_LENS_INSTRUCTIONS,
  CODEX_STAVE_NATIVE_BROWSER_INSTRUCTIONS,
  isCodexNativeBrowserPluginEnabled,
  resolveCodexInstructionRefresh,
  resolveCodexNativeBrowserPluginEnabled,
} from "../electron/providers/codex-runtime-config";
import { shouldStartFreshCodexGrantThread } from "../electron/providers/codex-thread-session";
import { WORKSPACE_SCRATCH_INSTRUCTION, WORKSPACE_SCRATCH_SUBAGENT_DELEGATION_INSTRUCTION } from "../src/lib/workspace-scratch";
import { mapCodexHookCatalogGroups } from "../electron/providers/codex-snapshot-mappers";
import { CodexThreadTokenUsage, mapCodexTokenUsageBreakdown } from "../electron/providers/codex-token-usage";
import {
  buildCodexTerminalFailureEvents,
  resolveCodexTurnCompletionStopReason,
  toCodexUserFacingErrorMessage,
} from "../electron/providers/codex-app-server-errors";

const SCRATCH_WITH_SUBAGENT_LINE = `${WORKSPACE_SCRATCH_INSTRUCTION}\n${WORKSPACE_SCRATCH_SUBAGENT_DELEGATION_INSTRUCTION}`;

function encodeJwtPayload(payload: Record<string, unknown>) {
  const encoded = Buffer.from(JSON.stringify(payload))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `header.${encoded}.signature`;
}

describe("Codex MCP runtime status", () => {
  test("accepts the App Server snake_case OAuth URL", () => {
    expect(
      resolveCodexMcpOauthAuthorizationUrl({
        authorization_url: "https://auth.example.test",
      }),
    ).toBe("https://auth.example.test");
  });

  test("maps startup failures that require OAuth again", () => {
    expect(
      parseCodexMcpRuntimeNotification({
        method: "mcpServer/startupStatus/updated",
        params: {
          name: "github",
          status: "failed",
          failureReason: "reauthenticationRequired",
          error: { message: "Token expired." },
        },
      }),
    ).toMatchObject({
      name: "github",
      connectionStatus: "needs-auth",
      failureReason: "reauthenticationRequired",
      lastError: "Token expired.",
    });
  });

  test("keeps a completed OAuth login in startup until the server is ready", () => {
    expect(
      parseCodexMcpRuntimeNotification({
        method: "mcpServer/oauthLogin/completed",
        params: { name: "github", success: true },
      }),
    ).toMatchObject({
      name: "github",
      connectionStatus: "starting",
    });
  });

  test("clears a stale authentication failure when startup recovers", () => {
    expect(
      parseCodexMcpRuntimeNotification({
        method: "mcpServer/startupStatus/updated",
        params: {
          name: "github",
          status: "ready",
          failureReason: null,
          error: null,
        },
      }),
    ).toEqual(
      expect.objectContaining({
        name: "github",
        connectionStatus: "connected",
        failureReason: undefined,
      }),
    );
  });
});

// Stave's allowed request subset, validated against
// `codex app-server generate-json-schema --experimental --out <dir>` for
// Codex CLI/App Server 0.165.0, including experimental notification schemas.
// Older-runtime capability fixtures below intentionally retain their versions.
const GENERATED_CODEX_APP_SERVER_V2_TURN_START_PARAM_KEYS: Set<string> =
  new Set([
    "approvalPolicy",
    "approvalsReviewer",
    "clientUserMessageId",
    "cwd",
    "effort",
    "input",
    "model",
    "outputSchema",
    "personality",
    "sandboxPolicy",
    "serviceTier",
    "summary",
    "threadId",
  ] as const);

const GENERATED_CODEX_APP_SERVER_V2_THREAD_START_PARAM_KEYS: Set<string> =
  new Set([
    "approvalPolicy",
    "approvalsReviewer",
    "baseInstructions",
    "config",
    "cwd",
    "developerInstructions",
    "ephemeral",
    "model",
    "modelProvider",
    "personality",
    "sandbox",
    "serviceName",
    "serviceTier",
    "sessionStartSource",
    "threadSource",
  ] as const);

const GENERATED_CODEX_APP_SERVER_V2_THREAD_RESUME_PARAM_KEYS: Set<string> =
  new Set([
    "approvalPolicy",
    "approvalsReviewer",
    "baseInstructions",
    "config",
    "cwd",
    "developerInstructions",
    "excludeTurns",
    "model",
    "modelProvider",
    "personality",
    "sandbox",
    "serviceTier",
    "threadId",
  ] as const);

describe("Codex thread actions", () => {
  test("maps the forked thread id and copied native turn ids", () => {
    expect(
      mapCodexThreadForkResponse({
        thread: {
          id: "thread-fork",
          turns: [{ id: "turn-1" }, { id: "turn-2" }],
        },
      }),
    ).toEqual({
      ok: true,
      detail: "Forked Codex thread.",
      threadId: "thread-fork",
      turnIds: ["turn-1", "turn-2"],
    });
  });
});

function expectGeneratedTurnStartParamKeys(value: object) {
  const unexpectedKeys = Object.keys(value).filter(
    (key) => !GENERATED_CODEX_APP_SERVER_V2_TURN_START_PARAM_KEYS.has(key),
  );
  expect(unexpectedKeys).toEqual([]);
}

function expectGeneratedThreadStartParamKeys(value: object) {
  const unexpectedKeys = Object.keys(value).filter(
    (key) => !GENERATED_CODEX_APP_SERVER_V2_THREAD_START_PARAM_KEYS.has(key),
  );
  expect(unexpectedKeys).toEqual([]);
}

function expectGeneratedThreadResumeParamKeys(value: object) {
  const unexpectedKeys = Object.keys(value).filter(
    (key) => !GENERATED_CODEX_APP_SERVER_V2_THREAD_RESUME_PARAM_KEYS.has(key),
  );
  expect(unexpectedKeys).toEqual([]);
}

describe("Codex /goal slash command helpers", () => {
  test("parses goal view, clear, pause, resume, and set commands", () => {
    expect(parseCodexGoalSlashCommand("/goal")).toEqual({ kind: "get" });
    expect(parseCodexGoalSlashCommand(" /goal clear ")).toEqual({
      kind: "clear",
    });
    expect(parseCodexGoalSlashCommand("/goal pause")).toEqual({
      kind: "status",
      status: "paused",
    });
    expect(parseCodexGoalSlashCommand("/goal resume")).toEqual({
      kind: "status",
      status: "active",
    });
    expect(
      parseCodexGoalSlashCommand(
        "/goal Finish the migration and keep tests green",
      ),
    ).toEqual({
      kind: "set",
      objective: "Finish the migration and keep tests green",
    });
    expect(parseCodexGoalSlashCommand("/goals")).toBeNull();
  });

  test("formats Codex goal state for the transcript", () => {
    expect(
      formatCodexGoal({
        threadId: "thread-1",
        objective: "Finish the migration",
        status: "budgetLimited",
        tokenBudget: 10_000,
        tokensUsed: 2500,
        timeUsedSeconds: 125,
        createdAt: 0,
        updatedAt: 0,
      }),
    ).toBe(
      [
        "Codex goal: Finish the migration",
        "Status: budget limited",
        "Usage: 2500 / 10000 tokens, 2m 5s",
      ].join("\n"),
    );
  });

  test("sets a Codex thread goal through App Server", async () => {
    const calls: Array<{ method: string; params: unknown }> = [];
    const events = await runCodexGoalSlashCommand({
      threadId: "thread-1",
      input: "/goal Finish the migration",
      client: {
        async request(method, params) {
          calls.push({ method, params });
          return {
            goal: {
              threadId: "thread-1",
              objective: "Finish the migration",
              status: "active",
              tokenBudget: null,
              tokensUsed: 0,
              timeUsedSeconds: 0,
              createdAt: 0,
              updatedAt: 0,
            },
          };
        },
      },
    });

    expect(calls).toEqual([
      {
        method: "thread/goal/set",
        params: {
          threadId: "thread-1",
          objective: "Finish the migration",
          status: "active",
        },
      },
    ]);
    expect(events).toEqual([
      {
        type: "goal_status",
        providerId: "codex",
        goal: {
          providerId: "codex",
          nativeSessionId: "thread-1",
          objective: "Finish the migration",
          status: "active",
          tokenBudget: null,
          tokensUsed: 0,
          timeUsedSeconds: 0,
          createdAt: 0,
          updatedAt: 0,
        },
      },
      { type: "done" },
    ]);
  });

  test("does not pause when no Codex thread goal exists", async () => {
    const calls: Array<{ method: string; params: unknown }> = [];
    const events = await runCodexGoalSlashCommand({
      threadId: "thread-1",
      input: "/goal pause",
      client: {
        async request(method, params) {
          calls.push({ method, params });
          return { goal: null };
        },
      },
    });

    expect(calls).toEqual([
      {
        method: "thread/goal/get",
        params: { threadId: "thread-1" },
      },
    ]);
    expect(events).toEqual([
      {
        type: "goal_status",
        providerId: "codex",
        goal: null,
      },
      {
        type: "text",
        text: "No Codex goal is set for this thread.",
      },
      { type: "done" },
    ]);
  });
});

describe("mapCodexElicitationToUserInput", () => {
  test("maps form-mode elicitation schema into shared user-input questions", () => {
    const mapped = mapCodexElicitationToUserInput({
      message: "Pick the current workspace and confirm write access.",
      requestedSchema: {
        type: "object",
        properties: {
          workspaceId: {
            type: "string",
            title: "Workspace",
            oneOf: [
              { const: "ws-1", title: "Main workspace" },
              { const: "ws-2", title: "Review workspace" },
            ],
            default: "ws-1",
          },
          confirm: {
            type: "boolean",
            description: "Allow the tool to continue",
            default: true,
          },
          retries: {
            type: "integer",
            description: "Retry count",
            default: 2,
          },
        },
        required: ["workspaceId", "confirm"],
      },
    });

    expect(mapped?.mode).toBe("form");
    expect(mapped?.questions).toEqual([
      {
        key: "workspaceId",
        header: "Pick the current workspace and confirm write access.",
        question: "Provide Workspace.",
        inputType: "text",
        options: [
          { label: "Main workspace", description: "Provide Workspace." },
          { label: "Review workspace", description: "Provide Workspace." },
        ],
        allowCustom: false,
        required: true,
        defaultValue: "Main workspace",
      },
      {
        key: "confirm",
        header: "Pick the current workspace and confirm write access.",
        question: "Allow the tool to continue",
        inputType: "boolean",
        options: [
          { label: "Yes", description: "true" },
          { label: "No", description: "false" },
        ],
        allowCustom: false,
        required: true,
        defaultValue: "Yes",
      },
      {
        key: "retries",
        header: "Pick the current workspace and confirm write access.",
        question: "Retry count",
        inputType: "integer",
        options: [],
        allowCustom: true,
        required: false,
        placeholder: "retries",
        defaultValue: "2",
      },
    ]);
  });

  test("maps url-mode elicitation into a notice card", () => {
    const mapped = mapCodexElicitationToUserInput({
      mode: "url",
      message: "Authorize the integration in your browser.",
      url: "https://example.com/connect",
      elicitationId: "elicitation-1",
    });

    expect(mapped).toEqual({
      mode: "url",
      questions: [
        {
          key: "__elicitation_url__",
          header: "MCP URL Elicitation",
          question: "Authorize the integration in your browser.",
          inputType: "url_notice",
          options: [],
          allowCustom: false,
          required: false,
          linkUrl: "https://example.com/connect",
        },
      ],
      fields: [],
    });
  });

  test("maps MCP tool-call elicitation into an approval card", () => {
    const mapped = mapCodexElicitationToApproval({
      mode: "form",
      message:
        'Allow the stave-local MCP server to run tool "stave_list_repositories"?',
      requestedSchema: {
        type: "object",
        properties: {},
      },
      _meta: {
        codex_approval_kind: "mcp_tool_call",
        tool_description:
          "List projects already registered in the local Stave desktop app.",
      },
    });

    expect(mapped).toEqual({
      toolName: "stave_list_repositories",
      description:
        "List projects already registered in the local Stave desktop app.",
    });
  });

  test("auto-approves only Stave Local MCP tool calls when explicitly enabled", () => {
    const approvalParams = {
      mode: "form",
      serverName: "stave-local",
      message:
        'Allow the stave-local MCP server to run tool "stave_lens_navigate"?',
      requestedSchema: {
        type: "object",
        properties: {},
      },
      _meta: {
        codex_approval_kind: "mcp_tool_call",
      },
    };

    expect(
      shouldAutoApproveStaveLocalMcpElicitation({
        enabled: true,
        params: approvalParams,
      }),
    ).toBe(true);
    expect(
      shouldAutoApproveStaveLocalMcpElicitation({
        enabled: false,
        params: approvalParams,
      }),
    ).toBe(false);
    expect(
      shouldAutoApproveStaveLocalMcpElicitation({
        enabled: true,
        params: {
          ...approvalParams,
          serverName: "external-tools",
        },
      }),
    ).toBe(false);
    expect(
      shouldAutoApproveStaveLocalMcpElicitation({
        enabled: true,
        params: {
          ...approvalParams,
          _meta: {},
        },
      }),
    ).toBe(false);
  });

  test("auto-approves always-allowed Stave tools even when the flag is off, matching Claude", () => {
    const buildParams = (toolName: string) => ({
      mode: "form",
      serverName: "stave-local",
      message: `Allow the stave-local MCP server to run tool "${toolName}"?`,
      requestedSchema: { type: "object", properties: {} },
      _meta: { codex_approval_kind: "mcp_tool_call", tool_name: toolName },
    });

    // Read-only / workspace-metadata tools: allowed in every posture, exactly
    // as `resolveClaudePermissionModeDecision` allows them in every mode.
    for (const toolName of [
      "stave_list_delegated_tasks",
      "stave_get_workspace_information",
      "stave_append_workspace_notes",
      "stave_remember",
      "stave_forget",
    ]) {
      expect(
        shouldAutoApproveStaveLocalMcpElicitation({
          enabled: false,
          params: buildParams(toolName),
        }),
      ).toBe(true);
      expect(
        shouldAutoApproveStaveLocalMcpElicitation({
          enabled: true,
          params: buildParams(toolName),
        }),
      ).toBe(true);
    }

    // Agent-starting / agent-stopping tools keep following the run's posture.
    for (const toolName of [
      "stave_delegate_task",
      "stave_stop_delegated_task",
      "stave_run_task",
    ]) {
      expect(
        shouldAutoApproveStaveLocalMcpElicitation({
          enabled: false,
          params: buildParams(toolName),
        }),
      ).toBe(false);
      expect(
        shouldAutoApproveStaveLocalMcpElicitation({
          enabled: true,
          params: buildParams(toolName),
        }),
      ).toBe(true);
    }
  });

  test("decodes namespaced tool names and falls back to prompting when undecodable", () => {
    const withToolName = (toolName: string) => ({
      mode: "form",
      serverName: "stave-local",
      message: "Allow this tool?",
      requestedSchema: { type: "object", properties: {} },
      _meta: { codex_approval_kind: "mcp_tool_call", tool_name: toolName },
    });

    for (const decorated of [
      "stave-local__stave_list_delegated_tasks",
      "stave-local.stave_list_delegated_tasks",
      "  STAVE_LIST_DELEGATED_TASKS  ",
    ]) {
      expect(
        shouldAutoApproveStaveLocalMcpElicitation({
          enabled: false,
          params: withToolName(decorated),
        }),
      ).toBe(true);
    }

    // No parseable tool name: Codex's inference yields "MCP tool", which is in
    // no allowlist, so the request must still reach the user.
    expect(
      shouldAutoApproveStaveLocalMcpElicitation({
        enabled: false,
        params: {
          mode: "form",
          serverName: "stave-local",
          message: "Allow this tool?",
          requestedSchema: { type: "object", properties: {} },
          _meta: { codex_approval_kind: "mcp_tool_call" },
        },
      }),
    ).toBe(false);
  });

  test("keeps generic empty-form elicitation as submit-or-decline user input", () => {
    const mapped = mapCodexElicitationToUserInput({
      mode: "form",
      message: "Confirm the action.",
      requestedSchema: {
        type: "object",
        properties: {},
      },
    });

    expect(mapped).toEqual({
      mode: "form",
      questions: [
        {
          key: "__elicitation_accept__",
          header: "Confirm the action.",
          question:
            "Submit to allow this MCP request, or decline to cancel it.",
          inputType: "text",
          options: [],
          allowCustom: false,
          required: false,
        },
      ],
      fields: [],
    });
  });
});

describe("buildSandboxPolicy", () => {
  test("uses generated read-only sandbox policy shape", () => {
    const policy = buildSandboxPolicy({
      cwd: "/tmp/project",
      runtimeOptions: {
        codexFileAccess: "read-only",
        codexNetworkAccess: false,
      },
    });

    expect(policy).toEqual({
      type: "readOnly",
      networkAccess: false,
    });
    expect(policy).not.toHaveProperty("permissionProfile");
  });

  test("uses generated workspace-write sandbox policy shape", () => {
    const policy = buildSandboxPolicy({
      cwd: "/tmp/project",
      runtimeOptions: {
        codexFileAccess: "workspace-write",
        codexNetworkAccess: true,
      },
    });

    expect(policy).toEqual({
      type: "workspaceWrite",
      writableRoots: ["/tmp/project"],
      networkAccess: true,
      excludeTmpdirEnvVar: false,
      excludeSlashTmp: false,
    });
    expect(policy).not.toHaveProperty("permissionProfile");
  });
});

describe("Codex bundled plugin and browser tooling overrides", () => {
  test("exposes the native Chrome plugin only to explicit @web turns", () => {
    expect(
      buildCodexNativeBrowserTurnConfigOverrides({
        requested: false,
        userEnabled: true,
      }),
    ).toEqual({
      "plugins.chrome@openai-bundled.enabled": false,
      "plugins.unified-computer-use@openai-bundled.enabled": false,
    });
    expect(
      buildCodexNativeBrowserTurnConfigOverrides({
        requested: true,
        userEnabled: true,
      }),
    ).toEqual({
      "plugins.chrome@openai-bundled.enabled": true,
      "plugins.unified-computer-use@openai-bundled.enabled": true,
    });
    expect(
      buildCodexNativeBrowserTurnConfigOverrides({
        requested: true,
        userEnabled: false,
      }),
    ).toEqual({ "plugins.chrome@openai-bundled.enabled": false,
      "plugins.unified-computer-use@openai-bundled.enabled": false });
  });

  test("reads the user's native Chrome plugin setting from App Server inventory", () => {
    expect(
      isCodexNativeBrowserPluginEnabled({
        marketplaces: [
          {
            plugins: [
              {
                id: "unified-computer-use@openai-bundled",
                installed: true,
                enabled: true,
              },
              {
                id: "chrome@openai-bundled",
                installed: true,
                enabled: true,
              },
            ],
          },
        ],
      }),
    ).toBe(true);
    expect(
      isCodexNativeBrowserPluginEnabled({
        marketplaces: [
          {
            plugins: [
              {
                id: "unified-computer-use@openai-bundled",
                installed: true,
                enabled: true,
              },
              {
                id: "chrome@openai-bundled",
                installed: true,
                enabled: false,
              },
            ],
          },
        ],
      }),
    ).toBe(false);
  });

  test("fails closed when Codex plugin inventory is unavailable", async () => {
    expect(
      await resolveCodexNativeBrowserPluginEnabled({
        requested: true,
        cwd: "/tmp/project",
        request: async () => {
          throw new Error("inventory unavailable");
        },
      }),
    ).toBe(false);
  });

  test("always disables the ChatGPT bundled browser plugin in thread config overrides", () => {
    const config = buildCodexConfigOverrides({});

    expect(config).toMatchObject({
      "plugins.browser@openai-bundled.enabled": false,
    });
  });

  test("keeps the plugin disable override alongside runtime option overrides", () => {
    const config = buildCodexConfigOverrides({
      runtimeOptions: {
        codexFastMode: true,
        codexReasoningEffort: "high",
      },
    });

    expect(config).toMatchObject({
      "plugins.browser@openai-bundled.enabled": false,
      "features.fast_mode": true,
    });
  });

  test("forwards indexed search and writes approval through current config keys", () => {
    const config = buildCodexConfigOverrides({
      runtimeOptions: {
        codexWebSearch: "indexed",
        codexAppToolApprovalMode: "writes",
      },
    });

    expect(config).toMatchObject({
      web_search: "indexed",
      "apps._default.default_tools_approval_mode": "writes",
    });
  });

  test("a primary turn's instructions say whose language to answer in; a secondary run's do not", () => {
    // Same rule and same exclusion as the Claude adapter.
    expect(buildCodexDeveloperInstructions({ runtimeOptions: { responseStylePrompt: "Be brief." } })).toContain(REPLY_LANGUAGE_RULE);
    expect(buildCodexDeveloperInstructions({ secondaryReadOnly: true })).not.toContain(REPLY_LANGUAGE_RULE);
  });

  test("always appends native browser guidance to developer instructions", () => {
    const withoutBasePrompt = buildCodexDeveloperInstructions({});
    expect(withoutBasePrompt).toBe(
      `${REPLY_LANGUAGE_RULE}\n\n${CODEX_STAVE_NATIVE_BROWSER_INSTRUCTIONS}\n\n${SCRATCH_WITH_SUBAGENT_LINE}`,
    );

    const withBasePrompt = buildCodexDeveloperInstructions({
      runtimeOptions: {
        claudeSystemPrompt: "Base system prompt.",
      },
    });
    expect(withBasePrompt).toBe(
      `${REPLY_LANGUAGE_RULE}\n\nBase system prompt.\n\n${CODEX_STAVE_NATIVE_BROWSER_INSTRUCTIONS}\n\n${SCRATCH_WITH_SUBAGENT_LINE}`,
    );
    expect(withBasePrompt).toContain(
      "Use the runtime's web-search tool for general web research",
    );
    expect(withBasePrompt).toContain("`@web` explicitly requests");
    expect(withBasePrompt).toContain("`cua_repl`");
    expect(withBasePrompt).toContain("`cua.getState()`");
    expect(withBasePrompt).toContain("`cua.getTab(...)`");
    expect(withBasePrompt).toContain("existing tabs and signed-in page state");
    expect(withBasePrompt).toContain("unattended automation");
    expect(withBasePrompt).toContain("in-app browser (`iab`)");
    expect(withBasePrompt).toContain("desktop UI control");
  });

  test("tells a writing thread about the scratch folder, never a read-only secondary one", () => {
    const primary = buildCodexDeveloperInstructions({});
    expect(primary).toContain(WORKSPACE_SCRATCH_INSTRUCTION);
    expect(primary).toContain(".stave/scratch/");
    const secondary = buildCodexDeveloperInstructions({ secondaryReadOnly: true });
    expect(secondary).not.toContain(WORKSPACE_SCRATCH_INSTRUCTION);
    expect(secondary).not.toContain(".stave/scratch");
  });

  test("asks the lead to give each subagent its own scratch folder unless subagents are off", () => {
    // Codex has no hook that can rewrite a subagent's brief, so the lead passes the line on.
    const primary = buildCodexDeveloperInstructions({});
    expect(primary).toContain(WORKSPACE_SCRATCH_SUBAGENT_DELEGATION_INSTRUCTION);
    expect(WORKSPACE_SCRATCH_SUBAGENT_DELEGATION_INSTRUCTION).toContain("spawn_agent");
    expect(WORKSPACE_SCRATCH_SUBAGENT_DELEGATION_INSTRUCTION).toContain(".stave/scratch/agents/<short-name>/");
    const withoutSubagents = buildCodexDeveloperInstructions({ runtimeOptions: { nativeSubagents: [] } });
    expect(withoutSubagents).toContain(WORKSPACE_SCRATCH_INSTRUCTION);
    expect(withoutSubagents).not.toContain(WORKSPACE_SCRATCH_SUBAGENT_DELEGATION_INSTRUCTION);
    expect(buildCodexDeveloperInstructions({ secondaryReadOnly: true })).not.toContain("spawn_agent");
  });

  test("includes Lens guidance only when the Stave local MCP is registered", () => {
    // Without the MCP there are no `stave_lens_*` tools, so the block would be
    // several hundred tokens of instructions about tools that do not exist.
    const withoutLens = buildCodexDeveloperInstructions({});
    expect(withoutLens).not.toContain("stave_lens_snapshot");
    expect(withoutLens).not.toContain("Stave Lens tooling");

    const withLens = buildCodexDeveloperInstructions({
      hasStaveLocalMcp: true,
    });
    expect(withLens).toBe(
      `${REPLY_LANGUAGE_RULE}\n\n${CODEX_STAVE_NATIVE_BROWSER_INSTRUCTIONS}\n\n${CODEX_STAVE_LENS_INSTRUCTIONS}\n\n${SCRATCH_WITH_SUBAGENT_LINE}`,
    );
    expect(withLens).toContain(
      "only when a change to the current project requires visual inspection",
    );
    expect(withLens).toContain("stave_lens_snapshot");
    expect(withLens).toContain("stave_lens_present_session");
    expect(withLens).toContain("hidden");
    expect(withLens).toContain("app-wide Stave approval dialog");
    expect(withLens).toContain("Never claim");
    expect(withLens.length).toBeGreaterThan(withoutLens.length);
  });

  test("rotates the instruction profile, not the thread, when Lens guidance toggles", () => {
    // The profile still changes so the runtime can detect it...
    expect(buildCodexInstructionProfileKey({})).not.toBe(
      buildCodexInstructionProfileKey({ hasStaveLocalMcp: true }),
    );
    // ...but the thread key ignores instructions entirely: a Lens toggle, a
    // response-style edit, or a worker change must not cold-start the thread.
    const base = {
      taskId: "task-1",
      cwd: "/tmp/project",
      runtimeOptions: { model: "gpt-5.6-sol", responseStylePrompt: "Be terse." },
    };
    expect(buildCodexThreadKey(base)).toBe(
      buildCodexThreadKey({
        ...base,
        runtimeOptions: { model: "gpt-5.6-sol", responseStylePrompt: "Be verbose." },
      }),
    );
    // Model and bound secrets still rotate it.
    expect(buildCodexThreadKey(base)).not.toBe(
      buildCodexThreadKey({ ...base, runtimeOptions: { model: "gpt-5.6-terra" } }),
    );
    expect(buildCodexThreadKey(base)).not.toBe(
      buildCodexThreadKey({ ...base, boundSecretFingerprint: "abc" }),
    );
  });

  test("starts a fresh thread when turn-scoped collaboration grants change", () => {
    expect(
      shouldStartFreshCodexGrantThread({
        resumeThreadId: "thread-without-advisor",
        previousProfile: "none",
        currentProfile: '["advisor-key",""]',
      }),
    ).toBe(true);
    expect(
      shouldStartFreshCodexGrantThread({
        resumeThreadId: "thread-with-advisor",
        previousProfile: '["advisor-key",""]',
        currentProfile: "none",
      }),
    ).toBe(true);
    expect(
      shouldStartFreshCodexGrantThread({
        resumeThreadId: "persisted-thread-after-restart",
        currentProfile: '["advisor-key",""]',
      }),
    ).toBe(true);
    expect(
      shouldStartFreshCodexGrantThread({
        resumeThreadId: "stable-thread",
        previousProfile: "none",
        currentProfile: "none",
      }),
    ).toBe(false);
    expect(
      shouldStartFreshCodexGrantThread({
        resumeThreadId: "advisor-channel-thread",
        previousProfile: '["advisor-key",""]',
        currentProfile: '["advisor-key",""]',
      }),
    ).toBe(false);
    expect(
      shouldStartFreshCodexGrantThread({
        resumeThreadId: "stale-advisor-channel-thread",
        previousProfile: '["old-advisor-key",""]',
        currentProfile: '["new-advisor-key",""]',
      }),
    ).toBe(true);
  });

  test("sends a one-time refresh block only when a resumed thread's instructions changed", () => {
    const instructions = "Follow the new style.";
    // Fresh thread: it already saw the current instructions.
    expect(
      resolveCodexInstructionRefresh({
        resumed: false,
        previousProfile: undefined,
        currentProfile: "b",
        developerInstructions: instructions,
      }),
    ).toBeNull();
    // Resumed with the same profile: nothing to say.
    expect(
      resolveCodexInstructionRefresh({
        resumed: true,
        previousProfile: "a",
        currentProfile: "a",
        developerInstructions: instructions,
      }),
    ).toBeNull();
    // Resumed with a changed profile: the block replaces the earlier contract.
    const changed = resolveCodexInstructionRefresh({
      resumed: true,
      previousProfile: "a",
      currentProfile: "b",
      developerInstructions: instructions,
    });
    expect(changed).toStartWith(CODEX_INSTRUCTION_REFRESH_HEADER);
    expect(changed).toContain("replaces the developer instructions");
    expect(changed).toEndWith(instructions);
    // Unknown previous profile (app restart): refresh once rather than guess.
    expect(
      resolveCodexInstructionRefresh({
        resumed: true,
        previousProfile: undefined,
        currentProfile: "b",
        developerInstructions: instructions,
      }),
    ).toBe(changed);
    // No instructions at all: nothing to carry.
    expect(
      resolveCodexInstructionRefresh({
        resumed: true,
        previousProfile: "a",
        currentProfile: "b",
        developerInstructions: undefined,
      }),
    ).toBeNull();
  });

  test("forwards the plugin disable override through thread/start config", () => {
    const params = buildCodexThreadStartParams({
      cwd: "/tmp/project",
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "never",
    });

    expectGeneratedThreadStartParamKeys(params);
    expect(params).toMatchObject({
      config: {
        "plugins.browser@openai-bundled.enabled": false,
      },
    });
  });

  test("builds an isolated read-only Advisor thread", () => {
    const params = buildCodexThreadStartParams({
      cwd: "/tmp/project",
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "never",
      isolated: true,
      runtimeOptions: {
        model: "gpt-5.6-terra",
        codexNetworkAccess: false,
        codexWebSearch: "disabled",
      },
    });

    expectGeneratedThreadStartParamKeys(params);
    expect(params).toMatchObject({
      model: "gpt-5.6-terra",
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "never",
      config: {
        network_access: false,
        web_search: "disabled",
      },
    });
    expect(params.developerInstructions).toContain("Do not call tools");
    expect(params.config).not.toHaveProperty("developer_instructions");
  });

  test("disables discovered MCP servers through a nested table, never quoted keys", () => {
    // Codex splits an override key on `.` and takes each segment verbatim, so
    // `mcp_servers."slack".enabled` addresses a server literally named
    // `"slack"` whose table has no transport — and Codex then refuses to load
    // the configuration at all.
    const config = buildCodexMcpDisableConfigOverrides([
      "slack",
      'quoted"name',
      "weird.name",
    ]);

    expect(config).toEqual({
      mcp_servers: {
        slack: { enabled: false },
        'quoted"name': { enabled: false },
        "weird.name": { enabled: false },
      },
    });
  });

  test("scopes the Stave MCP URL to one unattended automation", () => {
    expect(
      buildCodexUnattendedAutomationMcpOverrides({
        mcpUrl: "http://127.0.0.1:39517/mcp",
        authorizationToken: "authorization-placeholder",
      }),
    ).toEqual({
      "mcp_servers.stave-local.url":
        "http://127.0.0.1:39517/mcp?staveUnattendedAutomation=authorization-placeholder",
    });
  });

  test("merges fail-closed MCP overrides into an ephemeral thread", () => {
    const params = buildCodexThreadStartParams({
      cwd: "/tmp/project",
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "never",
      configOverrides: {
        mcp_servers: { slack: { enabled: false } },
      },
    });

    expectGeneratedThreadStartParamKeys(params);
    expect(params).toMatchObject({
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "never",
      config: {
        mcp_servers: { slack: { enabled: false } },
      },
    });
  });
});

describe("Codex H1 runtime capability guards", () => {
  test("downgrades unsupported indexed search and strips app approval modes", () => {
    const runtimeOptions = {
      codexWebSearch: "indexed" as const,
      codexAppToolApprovalMode: "writes" as const,
    };
    const legacy = applyCodexRuntimeCapabilityDowngrades({
      capabilities: resolveProviderRuntimeCapabilities({
        providerId: "codex",
        versionText: "0.141.0",
      }),
      runtimeOptions,
    });
    const current = applyCodexRuntimeCapabilityDowngrades({
      capabilities: resolveProviderRuntimeCapabilities({
        providerId: "codex",
        versionText: "0.145.0",
      }),
      runtimeOptions,
    });

    expect(legacy).toMatchObject({ codexWebSearch: "cached" });
    expect(legacy?.codexAppToolApprovalMode).toBeUndefined();
    expect(current).toMatchObject(runtimeOptions);
  });

  test("normalizes hook lifecycle without exposing hook commands or output", () => {
    const event = mapCodexHookNotificationToBridgeEvent({
      threadId: "thread-1",
      turnId: "turn-1",
      run: {
        id: "hook-1",
        eventName: "user_prompt_submit",
        handlerType: "command",
        sourcePath: "/tmp/hooks.json",
        status: "completed",
        command: "secret-command --token hidden",
        entries: [{ output: "sensitive hook output" }],
      },
    });

    expect(event).toEqual({
      type: "hook_activity",
      hookId: "hook-1",
      hookName: "command",
      hookSource: "/tmp/hooks.json",
      hookEvent: "user_prompt_submit",
      status: "completed",
    });
    expect(JSON.stringify(event)).not.toContain("secret-command");
    expect(JSON.stringify(event)).not.toContain("sensitive hook output");
    expect(
      mapCodexHookNotificationToBridgeEvent({ run: { status: "running" } }),
    ).toBeNull();
    expect(
      mapCodexHookNotificationToBridgeEvent({
        run: {
          id: "hook-2",
          eventName: "stop",
          handlerType: "command",
          status: "stopped",
        },
      }),
    ).toMatchObject({ status: "cancelled" });
  });

  test("gives a Codex file edit the activity row every other item type gets", () => {
    const item = {
      changes: [
        { path: "/repo/src/components/session/TurnActivity.tsx" },
        { path: "/repo/src/lib/providers/turn-status.ts" },
        // Repeats are the same edit reported twice, not two files.
        { path: "/repo/src/lib/providers/turn-status.ts" },
        { path: "  " },
      ],
    };

    expect(collectCodexFileChangePaths(item)).toEqual([
      "/repo/src/components/session/TurnActivity.tsx",
      "/repo/src/lib/providers/turn-status.ts",
    ]);
    expect(buildCodexFileChangeToolEvent({ itemId: "item-1", item })).toEqual({
      type: "tool",
      toolUseId: "item-1",
      // The provider's own token: the shelf normalizes it to the same
      // `Edit file` label Claude's `Edit` resolves to.
      toolName: "fileChange",
      input: JSON.stringify({
        paths: [
          "/repo/src/components/session/TurnActivity.tsx",
          "/repo/src/lib/providers/turn-status.ts",
        ],
      }),
      state: "input-available",
    });
    // A patch that named no file never opens a row.
    expect(
      buildCodexFileChangeToolEvent({
        itemId: "item-2",
        item: { changes: [] },
      }),
    ).toBeNull();
  });

  test("settles a completed file change and still emits its diffs", async () => {
    const emitted: unknown[] = [];
    const diffEvents = [
      {
        type: "code_diff" as const,
        filePath: "src/a.ts",
        oldContent: "",
        newContent: "a",
      },
    ];
    let resolveDiffs: () => void = () => {};
    const diffsDone = new Promise<void>((resolve) => {
      resolveDiffs = resolve;
    });

    emitCodexFileChangeEvents({
      itemId: "item-1",
      item: { changes: [{ path: "/repo/src/a.ts" }], status: "completed" },
      alreadyStarted: false,
      diffTracker: {
        buildDiffEvents: async () => ({ diffEvents, unresolvedPaths: [] }),
        buildFallbackEvents: () => [],
      } as never,
      emit: (events) => {
        emitted.push(...events);
        if (events.some((event) => event.type === "code_diff")) {
          resolveDiffs();
        }
      },
    });
    await diffsDone;

    expect(emitted).toEqual([
      {
        type: "tool",
        toolUseId: "item-1",
        toolName: "fileChange",
        input: JSON.stringify({ paths: ["/repo/src/a.ts"] }),
        state: "input-available",
      },
      { type: "tool_result", tool_use_id: "item-1", output: "/repo/src/a.ts" },
      diffEvents[0],
    ]);
  });

  test("closes an already-opened file change without re-announcing it", () => {
    const emitted: unknown[] = [];
    emitCodexFileChangeEvents({
      itemId: "item-1",
      item: { changes: [{ path: "/repo/src/a.ts" }], status: "failed" },
      alreadyStarted: true,
      diffTracker: {
        buildDiffEvents: async () => ({ diffEvents: [], unresolvedPaths: [] }),
        buildFallbackEvents: () => [],
      } as never,
      emit: (events) => emitted.push(...events),
    });

    // No second `tool` event, a failed result for the row, and the turn-level
    // error the runtime has always reported for a failed patch.
    expect(emitted).toEqual([
      {
        type: "tool_result",
        tool_use_id: "item-1",
        output: "[error] File change failed",
        isError: true,
      },
      {
        type: "error",
        message: "File change failed: /repo/src/a.ts",
        recoverable: false,
      },
    ]);
  });

  test("maps a read-only hook inventory without returning commands", () => {
    const groups = mapCodexHookCatalogGroups(
      [
        {
          cwd: "/tmp/project",
          hooks: [
            {
              key: "prompt-audit",
              eventName: "user_prompt_submit",
              handlerType: "command",
              enabled: true,
              source: "project",
              sourcePath: "/tmp/project/hooks.json",
              trustStatus: "trusted",
              isManaged: false,
              statusMessage: null,
              command: "must-not-surface --token hidden",
            },
          ],
          errors: [],
          warnings: ["Review local hooks before running them."],
        },
      ],
      "/tmp/fallback",
    );

    expect(groups[0]?.hooks[0]).toEqual({
      key: "prompt-audit",
      eventName: "user_prompt_submit",
      handlerType: "command",
      enabled: true,
      source: "project",
      sourcePath: "/tmp/project/hooks.json",
      trustStatus: "trusted",
      isManaged: false,
      statusMessage: null,
    });
    expect(JSON.stringify(groups)).not.toContain("must-not-surface");
  });
});

describe("Codex secondary request denial", () => {
  test("declines every interactive server request without waiting for renderer input", () => {
    expect(
      buildCodexSecondaryServerRequestDenial(
        "item/commandExecution/requestApproval",
      ),
    ).toEqual({ decision: "decline" });
    expect(
      buildCodexSecondaryServerRequestDenial(
        "item/permissions/requestApproval",
      ),
    ).toEqual({ permissions: {}, scope: "turn" });
    expect(
      buildCodexSecondaryServerRequestDenial("item/tool/requestUserInput"),
    ).toEqual({ answers: {} });
    expect(
      buildCodexSecondaryServerRequestDenial("mcpServer/elicitation/request"),
    ).toEqual({ action: "decline" });
    expect(
      buildCodexSecondaryServerRequestDenial(
        "account/chatgptAuthTokens/refresh",
      ),
    ).toBeNull();
  });
});

describe("Codex App Server payloads", () => {
  test("keeps thread/start payload within generated schema keys", () => {
    const params = buildCodexThreadStartParams({
      cwd: "/tmp/project",
      runtimeOptions: {
        model: "gpt-5.1",
        codexReasoningEffort: "high",
      },
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "never",
    });

    expectGeneratedThreadStartParamKeys(params);
    expect(params).not.toHaveProperty("experimentalRawEvents");
    expect(params).not.toHaveProperty("persistExtendedHistory");
    expect(params).toMatchObject({
      cwd: "/tmp/project",
      model: "gpt-5.1",
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "never",
    });
    expect(params.config).not.toHaveProperty("collaboration_mode_kind");
  });

  test("keeps thread/resume payload within generated schema keys", () => {
    const params = buildCodexThreadResumeParams({
      threadId: "thread-1",
      cwd: "/tmp/project",
      runtimeOptions: {
        model: "gpt-5.1",
        codexFastMode: true,
      },
    });

    expectGeneratedThreadResumeParamKeys(params);
    expect(params).not.toHaveProperty("experimentalRawEvents");
    expect(params).not.toHaveProperty("persistExtendedHistory");
    expect(params).toMatchObject({
      threadId: "thread-1",
      cwd: "/tmp/project",
      model: "gpt-5.1",
      excludeTurns: true,
      config: {
        "features.fast_mode": true,
      },
    });
  });

  test("keeps turn/start payload within generated schema keys", () => {
    const params = buildCodexTurnStartParams({
      threadId: "thread-1",
      prompt: "Draft a plan.",
      cwd: "/tmp/project",
      runtimeOptions: {
        model: "gpt-5.1",
        codexApprovalPolicy: "on-request",
        codexFileAccess: "danger-full-access",
        codexNetworkAccess: false,
        codexReasoningEffort: "high",
        codexReasoningSummary: "concise",
      },
    });

    expectGeneratedTurnStartParamKeys(params);
    expect(params).not.toHaveProperty("collaborationMode");
    expect(params).toMatchObject({
      threadId: "thread-1",
      cwd: "/tmp/project",
      approvalPolicy: "on-request",
      model: "gpt-5.1",
      effort: "high",
      summary: "concise",
      sandboxPolicy: {
        type: "dangerFullAccess",
      },
    });
  });

  test("adds native image items after the text prompt", () => {
    const params = buildCodexTurnStartParams({
      threadId: "thread-images",
      prompt: "Inspect the attached images.",
      cwd: "/tmp/project",
      nativeImageItems: [
        {
          type: "localImage",
          path: "/tmp/project/screenshot.png",
          detail: "original",
        },
        {
          type: "image",
          url: "data:image/png;base64,aW1hZ2U=",
          detail: "original",
        },
      ],
    });

    expectGeneratedTurnStartParamKeys(params);
    expect(params.input).toEqual([
      {
        type: "text",
        text: "Inspect the attached images.",
        text_elements: [],
      },
      {
        type: "localImage",
        path: "/tmp/project/screenshot.png",
        detail: "original",
      },
      {
        type: "image",
        url: "data:image/png;base64,aW1hZ2U=",
        detail: "original",
      },
    ]);
  });

  test("builds a turn/steer payload wrapping text like turn/start input", () => {
    const params = buildCodexTurnSteerParams({
      threadId: "thread-1",
      expectedTurnId: "turn-42",
      text: "Also update the changelog.",
      clientMessageId: "client-steer-42",
    });

    expect(params).toEqual({
      threadId: "thread-1",
      expectedTurnId: "turn-42",
      clientUserMessageId: "client-steer-42",
      input: [
        {
          type: "text",
          text: "Also update the changelog.",
          text_elements: [],
        },
      ],
    });
  });

  test("uses native turn/start outputSchema for isolated review turns", () => {
    const outputSchema = {
      type: "object",
      properties: {
        findings: { type: "array" },
      },
    };
    const params = buildCodexTurnStartParams({
      threadId: "thread-review-1",
      prompt: "Review the diff.",
      cwd: "/tmp/project",
      runtimeOptions: {
        codexFileAccess: "read-only",
        codexNetworkAccess: false,
        codexApprovalPolicy: "never",
      },
      outputSchema,
    });

    expectGeneratedTurnStartParamKeys(params);
    expect(params).toMatchObject({
      threadId: "thread-review-1",
      approvalPolicy: "never",
      outputSchema,
      sandboxPolicy: {
        type: "readOnly",
        networkAccess: false,
      },
    });
  });

  test("normalizes minimal turn reasoning to low for app-server tool compatibility", () => {
    const params = buildCodexTurnStartParams({
      threadId: "thread-1",
      prompt: "Run a normal turn.",
      cwd: "/tmp/project",
      runtimeOptions: {
        codexReasoningEffort: "minimal",
        codexWebSearch: "cached",
      },
    });

    expectGeneratedTurnStartParamKeys(params);
    expect(params).toMatchObject({
      effort: "low",
    });
  });
});

describe("summarizeCodexAppServerDebugMessage", () => {
  test("keeps capacity failures actionable and terminal", () => {
    expect(
      toCodexUserFacingErrorMessage({
        message: JSON.stringify({
          error: {
            type: "server_overloaded",
            message: "Selected model is at capacity.",
          },
          status: 503,
        }),
      }),
    ).toBe(
      "Selected model is at capacity. (status: 503)\nRetry later, or choose another model before resuming.",
    );

    expect(
      buildCodexTerminalFailureEvents({
        message: "Selected model is at capacity.",
        stopReason: "failed",
      }),
    ).toEqual([
      {
        type: "error",
        message:
          "Selected model is at capacity.\nRetry later, or choose another model before resuming.",
        recoverable: false,
      },
      { type: "done", stop_reason: "failed" },
    ]);

    expect(
      resolveCodexTurnCompletionStopReason({
        status: "interrupted",
        abortRequested: false,
      }),
    ).toBe("interrupted");
    expect(
      resolveCodexTurnCompletionStopReason({
        status: "completed",
        abortRequested: false,
      }),
    ).toBeUndefined();
  });

  test("summarizes app-server error notifications", () => {
    const summary = summarizeCodexAppServerDebugMessage({
      jsonrpc: "2.0",
      method: "error",
      params: {
        threadId: "thread-1",
        turnId: "turn-1",
        message: "Codex turn timed out waiting for completion.",
      },
    });

    expect(summary).toEqual({
      id: undefined,
      method: "error",
      threadId: "thread-1",
      turnId: "turn-1",
      status: undefined,
      errorMessage: "Codex turn timed out waiting for completion.",
    });
  });

  test("summarizes failed turn completions", () => {
    const summary = summarizeCodexAppServerDebugMessage({
      jsonrpc: "2.0",
      method: "turn/completed",
      params: {
        threadId: "thread-2",
        turn: {
          id: "turn-2",
          status: "failed",
          error: {
            message: "Codex turn timed out waiting for completion.",
          },
        },
      },
    });

    expect(summary).toEqual({
      id: undefined,
      method: "turn/completed",
      threadId: "thread-2",
      turnId: "turn-2",
      status: "failed",
      errorMessage: "Codex turn timed out waiting for completion.",
    });
  });

  test("formats nested model API JSON errors", () => {
    expect(
      formatCodexAppServerErrorMessage(
        JSON.stringify({
          type: "error",
          error: {
            type: "invalid_request_error",
            message:
              "The following tools cannot be used with reasoning.effort 'minimal': image_gen, web_search.",
            param: "tools",
          },
          status: 400,
        }),
      ),
    ).toBe(
      "The following tools cannot be used with reasoning.effort 'minimal': image_gen, web_search. (param: tools, status: 400)",
    );
  });
});

describe("toCodexConfigLayerDisplayValue", () => {
  test("prefers readable object fields over generic object stringification", () => {
    expect(
      toCodexConfigLayerDisplayValue({
        type: "file",
        path: "/tmp/codex/config.toml",
      }),
    ).toBe("file:/tmp/codex/config.toml");
  });

  test("joins array values for layered labels", () => {
    expect(
      toCodexConfigLayerDisplayValue([
        "workspace",
        { type: "file", path: "/tmp/codex/config.toml" },
      ]),
    ).toBe("workspace / file:/tmp/codex/config.toml");
  });
});

describe("createCodexAppServerElicitationPauseController", () => {
  test("increments and decrements timeout pause state for a resolved request", async () => {
    const calls: Array<{ method: string; params: unknown }> = [];
    const controller = createCodexAppServerElicitationPauseController({
      client: {
        request: async (method, params) => {
          calls.push({ method, params });
          return {
            count: method === "thread/increment_elicitation" ? 1 : 0,
            paused: true,
          };
        },
      },
      threadId: "thread-1",
    });

    await controller.begin("request-1");
    await controller.end("request-1");

    expect(calls).toEqual([
      {
        method: "thread/increment_elicitation",
        params: { threadId: "thread-1" },
      },
      {
        method: "thread/decrement_elicitation",
        params: { threadId: "thread-1" },
      },
    ]);
  });

  test("serializes resume behind an in-flight pause request", async () => {
    const calls: string[] = [];
    let releasePause: (() => void) | null = null;
    const pauseStarted = new Promise<void>((resolve) => {
      releasePause = resolve;
    });
    const controller = createCodexAppServerElicitationPauseController({
      client: {
        request: async (method) => {
          calls.push(method);
          if (method === "thread/increment_elicitation") {
            await pauseStarted;
            return { count: 1, paused: true };
          }
          return { count: 0, paused: false };
        },
      },
      threadId: "thread-race",
    });

    const beginPromise = controller.begin("request-1");
    const endPromise = controller.end("request-1");

    await Promise.resolve();
    expect(calls).toEqual(["thread/increment_elicitation"]);

    releasePause?.();
    await beginPromise;
    await endPromise;

    expect(calls).toEqual([
      "thread/increment_elicitation",
      "thread/decrement_elicitation",
    ]);
  });

  test("deduplicates request ids and drains outstanding pauses on endAll", async () => {
    const calls: string[] = [];
    const controller = createCodexAppServerElicitationPauseController({
      client: {
        request: async (method) => {
          calls.push(method);
          return { count: 1, paused: true };
        },
      },
      threadId: "thread-2",
    });

    await controller.begin("request-1");
    await controller.begin("request-1");
    await controller.begin("request-2");
    await controller.endAll();

    expect(calls).toEqual([
      "thread/increment_elicitation",
      "thread/increment_elicitation",
      "thread/decrement_elicitation",
      "thread/decrement_elicitation",
    ]);
  });

  test("endAll is safe after individual end calls", async () => {
    const calls: string[] = [];
    const controller = createCodexAppServerElicitationPauseController({
      client: {
        request: async (method) => {
          calls.push(method);
          return { count: 1, paused: true };
        },
      },
      threadId: "thread-endall-safe",
    });

    await controller.begin("req-1");
    await controller.begin("req-2");
    await controller.end("req-1");
    // endAll should only decrement req-2 (req-1 already ended)
    await controller.endAll();

    expect(calls).toEqual([
      "thread/increment_elicitation",
      "thread/increment_elicitation",
      "thread/decrement_elicitation",
      "thread/decrement_elicitation",
    ]);
  });

  test("does not decrement if the pause request failed", async () => {
    const calls: string[] = [];
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
      const controller = createCodexAppServerElicitationPauseController({
        client: {
          request: async (method) => {
            calls.push(method);
            if (method === "thread/increment_elicitation") {
              throw new Error("method failed");
            }
            return { count: 0, paused: false };
          },
        },
        threadId: "thread-3",
      });

      await controller.begin("request-1");
      await controller.end("request-1");

      expect(calls).toEqual(["thread/increment_elicitation"]);
    } finally {
      console.warn = originalWarn;
    }
  });
});

describe("resolveCodexChatgptAuthTokensRefreshResponse", () => {
  test("maps a ChatGPT auth token into an external refresh response", () => {
    const authToken = encodeJwtPayload({
      "https://api.openai.com/auth": {
        chatgpt_account_id: "acct_123",
        chatgpt_plan_type: "plus",
      },
    });

    expect(
      resolveCodexChatgptAuthTokensRefreshResponse({
        authStatus: {
          authMethod: "chatgpt",
          authToken,
          requiresOpenaiAuth: true,
        },
        accountStatus: {
          account: {
            type: "chatgpt",
            planType: "business",
          },
          requiresOpenaiAuth: true,
        },
      }),
    ).toEqual({
      accessToken: authToken,
      chatgptAccountId: "acct_123",
      chatgptPlanType: "business",
    });
  });

  test("treats previous account hints as non-blocking metadata", () => {
    const authToken = encodeJwtPayload({
      "https://api.openai.com/auth": {
        chatgpt_account_id: "acct_current",
        chatgpt_plan_type: "plus",
      },
    });

    expect(
      resolveCodexChatgptAuthTokensRefreshResponse({
        authStatus: {
          authMethod: "chatgptAuthTokens",
          authToken,
          requiresOpenaiAuth: true,
        },
        accountStatus: {
          account: {
            type: "chatgpt",
            planType: "plus",
          },
          requiresOpenaiAuth: true,
        },
        previousAccountId: "acct_other",
      }),
    ).toEqual({
      accessToken: authToken,
      chatgptAccountId: "acct_current",
      chatgptPlanType: "plus",
    });
  });
});

describe("describeJsonRpcLinePrefix", () => {
  test("extracts method and item metadata from a notification prefix", () => {
    const prefix =
      '{"jsonrpc":"2.0","method":"item/completed","params":{"threadId":"t1","item":{"id":"item_42","type":"commandExecution","aggregatedOutput":"...';

    expect(describeJsonRpcLinePrefix(prefix)).toEqual({
      method: "item/completed",
      itemType: "commandExecution",
      itemId: "item_42",
      responseId: null,
    });
  });

  test("extracts the envelope id from a response prefix", () => {
    const prefix = '{"jsonrpc":"2.0","id":7,"result":{"data":[{"name":"...';

    expect(describeJsonRpcLinePrefix(prefix)).toEqual({
      method: null,
      itemType: null,
      itemId: null,
      responseId: 7,
    });
  });

  test("does not mistake an item id for a response id on notifications", () => {
    const prefix =
      '{"jsonrpc":"2.0","method":"item/completed","params":{"item":{"id":"item_9","type":"mcpToolCall","result":"...';

    expect(describeJsonRpcLinePrefix(prefix).responseId).toBeNull();
  });

  test("returns nulls for an unrecognizable prefix", () => {
    expect(describeJsonRpcLinePrefix("garbage")).toEqual({
      method: null,
      itemType: null,
      itemId: null,
      responseId: null,
    });
  });
});

describe("resolveCodexApprovalDecisionTimeoutMs", () => {
  test("waits 45 minutes for interactive decisions by default", () => {
    expect(CODEX_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS).toBe(45 * 60 * 1000);
  });

  test("returns default when env var is unset", () => {
    expect(resolveCodexApprovalDecisionTimeoutMs({ envValue: undefined })).toBe(
      CODEX_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS,
    );
  });

  test("respects a positive integer env value", () => {
    expect(resolveCodexApprovalDecisionTimeoutMs({ envValue: "60000" })).toBe(
      60000,
    );
  });

  test("falls back for non-numeric or non-positive env values", () => {
    expect(resolveCodexApprovalDecisionTimeoutMs({ envValue: "abc" })).toBe(
      CODEX_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS,
    );
    expect(resolveCodexApprovalDecisionTimeoutMs({ envValue: "0" })).toBe(
      CODEX_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS,
    );
    expect(resolveCodexApprovalDecisionTimeoutMs({ envValue: "-5" })).toBe(
      CODEX_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS,
    );
  });

  test("respects an explicit override regardless of env value", () => {
    expect(
      resolveCodexApprovalDecisionTimeoutMs({
        envValue: "60000",
        override: 5000,
      }),
    ).toBe(5000);
  });
});

describe("Codex token usage mapping", () => {
  test("maps the v2 TokenUsageBreakdown including reasoning and cache write", () => {
    expect(
      mapCodexTokenUsageBreakdown({
        inputTokens: 100_000,
        outputTokens: 500,
        cachedInputTokens: 90_000,
        cacheWriteInputTokens: 4_000,
        reasoningOutputTokens: 320,
      }),
    ).toEqual({
      inputTokens: 100_000,
      outputTokens: 500,
      cacheReadTokens: 90_000,
      cacheCreationTokens: 4_000,
      thoughtTokens: 320,
    });
  });

  test("omits zero optional counters and tolerates a missing breakdown", () => {
    expect(
      mapCodexTokenUsageBreakdown({
        inputTokens: 10,
        outputTokens: 5,
        cachedInputTokens: 0,
        reasoningOutputTokens: 0,
      }),
    ).toEqual({ inputTokens: 10, outputTokens: 5 });
    expect(mapCodexTokenUsageBreakdown(undefined)).toBeNull();
  });
});

describe("Codex per-turn token usage", () => {
  const usage = (input: number, output: number, cached = 0) => ({
    inputTokens: input,
    outputTokens: output,
    cachedInputTokens: cached,
    reasoningOutputTokens: 0,
    totalTokens: input + output,
  });
  const update = (turnId: string, total: ReturnType<typeof usage>, last: ReturnType<typeof usage>, threadId = "thread-1") => ({
    method: "thread/tokenUsage/updated",
    params: { threadId, turnId, tokenUsage: { total, last, modelContextWindow: 400_000 } },
  });

  test("sums every model request of a turn, not just `last`", () => {
    const tracker = new CodexThreadTokenUsage();
    tracker.observe(update("turn-1", usage(1_000, 100, 800), usage(1_000, 100, 800)));
    tracker.observe(update("turn-1", usage(2_500, 160, 2_000), usage(1_500, 60, 1_200)));
    tracker.observe(update("turn-1", usage(4_500, 200, 3_700), usage(2_000, 40, 1_700)));
    expect(tracker.read("thread-1", "turn-1")).toEqual({ inputTokens: 4_500, outputTokens: 200, cacheReadTokens: 3_700 });
  });

  test("a later turn counts only its own requests on top of the thread total", () => {
    const tracker = new CodexThreadTokenUsage();
    tracker.observe(update("turn-1", usage(1_000, 100), usage(1_000, 100)));
    tracker.observe(update("turn-2", usage(2_200, 150), usage(1_200, 50)));
    tracker.observe(update("turn-2", usage(3_600, 190), usage(1_400, 40)));
    expect(tracker.read("thread-1", "turn-1")).toEqual({ inputTokens: 1_000, outputTokens: 100 });
    expect(tracker.read("thread-1", "turn-2")).toEqual({ inputTokens: 2_600, outputTokens: 90 });
  });

  test("a repeated snapshot (rate-limit refresh) or a re-estimate with zero `last` adds nothing", () => {
    const tracker = new CodexThreadTokenUsage();
    tracker.observe(update("turn-1", usage(1_000, 100), usage(1_000, 100)));
    // Rate limits arrive before the next turn's first response: same info, new turn.
    tracker.observe(update("turn-2", usage(1_000, 100), usage(1_000, 100)));
    tracker.observe(update("turn-2", usage(1_500, 130), usage(500, 30)));
    tracker.observe(update("turn-2", usage(1_500, 130), usage(0, 0)));
    expect(tracker.read("thread-1", "turn-2")).toEqual({ inputTokens: 500, outputTokens: 30 });
  });

  test("the usage replay after thread/resume is the baseline for the next turn", () => {
    const tracker = new CodexThreadTokenUsage();
    tracker.observe(update("old-turn", usage(50_000, 4_000), usage(9_000, 300)));
    tracker.observe(update("turn-3", usage(50_000, 4_000), usage(9_000, 300)));
    tracker.observe(update("turn-3", usage(61_000, 4_200), usage(11_000, 200)));
    expect(tracker.read("thread-1", "turn-3")).toEqual({ inputTokens: 11_000, outputTokens: 200 });
  });

  test("a total reset by a context overflow becomes the new baseline", () => {
    const tracker = new CodexThreadTokenUsage();
    tracker.observe(update("turn-1", usage(1_000, 100), usage(1_000, 100)));
    tracker.observe(update("turn-1", { ...usage(0, 0), totalTokens: 400_000 }, { ...usage(0, 0), totalTokens: 398_900 }));
    tracker.observe(update("turn-1", usage(700, 20), usage(700, 20)));
    expect(tracker.read("thread-1", "turn-1")).toEqual({ inputTokens: 1_700, outputTokens: 120 });
  });

  test("threads and turns are tracked apart; unknown ones read as null", () => {
    const tracker = new CodexThreadTokenUsage();
    tracker.observe(update("turn-a", usage(300, 30), usage(300, 30), "thread-a"));
    tracker.observe(update("turn-b", usage(900, 90), usage(400, 40), "thread-b"));
    expect(tracker.read("thread-a", "turn-a")).toEqual({ inputTokens: 300, outputTokens: 30 });
    expect(tracker.read("thread-b", "turn-b")).toEqual({ inputTokens: 400, outputTokens: 40 });
    expect(tracker.read("thread-a", "turn-b")).toBeNull();
    tracker.observe({ method: "turn/completed", params: { threadId: "thread-a", turnId: "turn-a" } });
    expect(tracker.read("thread-a", "turn-a")).toEqual({ inputTokens: 300, outputTokens: 30 });
  });
});


test("Codex usage-limit completion preserves its structured cause without confusing throttles or cancellation", () => {
  expect(resolveCodexTurnCompletionStopReason({ status: "failed", abortRequested: false, errorInfo: "usageLimitExceeded" })).toBe("usage_limit");
  expect(resolveCodexTurnCompletionStopReason({ status: "failed", abortRequested: false, errorMessage: "usage_limit_reached" })).toBe("usage_limit");
  expect(resolveCodexTurnCompletionStopReason({ status: "failed", abortRequested: false, errorMessage: "rate limit" })).toBe("failed");
  expect(resolveCodexTurnCompletionStopReason({ status: "failed", abortRequested: false, errorInfo: "contextWindowExceeded", errorMessage: "usage limit reached" })).toBe("failed");
  expect(resolveCodexTurnCompletionStopReason({ status: "failed", abortRequested: true, errorInfo: "usageLimitExceeded" })).toBe("user_abort");
  expect(buildCodexTerminalFailureEvents({ message: "usage_limit_reached" })[1]).toMatchObject({ type: "done", stop_reason: "usage_limit" });
});

describe("Codex Run auto-review", () => {
  const requested = { codexApprovalPolicy: "on-request" as const,
    codexApprovalsReviewer: "auto_review" as const, codexFileAccess: "workspace-write" as const,
    codexNetworkAccess: false };
  const capabilities = (versionText?: string) => resolveProviderRuntimeCapabilities({ providerId: "codex", versionText });

  test("passes the reviewer and raisable policy through thread start, resume and turn start", () => {
    const runtimeOptions = applyCodexRuntimeCapabilityDowngrades({ capabilities: capabilities("codex-cli 0.162.1"), runtimeOptions: requested });
    const start = buildCodexThreadStartParams({ cwd: "/tmp/repo", runtimeOptions });
    const resume = buildCodexThreadResumeParams({ threadId: "thread-1", cwd: "/tmp/repo", runtimeOptions });
    const turn = buildCodexTurnStartParams({ threadId: "thread-1", prompt: "Work", cwd: "/tmp/repo", runtimeOptions });
    expectGeneratedThreadStartParamKeys(start);
    expectGeneratedThreadResumeParamKeys(resume);
    expectGeneratedTurnStartParamKeys(turn);
    for (const params of [start, resume, turn]) {
      expect(params).toMatchObject({ approvalPolicy: "on-request", approvalsReviewer: "auto_review" });
    }
    expect(turn.sandboxPolicy).toMatchObject({ type: "workspaceWrite", networkAccess: false, writableRoots: ["/tmp/repo"] });
  });

  test("older, prerelease, unknown and unavailable runtimes fall back without sending unsupported fields", async () => {
    const { takeCodexAutoReviewFallbackNotice } = await import("../electron/providers/codex-runtime-capabilities");
    for (const cap of [capabilities("0.162.0"), capabilities("codex-cli 0.162.1-alpha.3"), capabilities(),
      resolveProviderRuntimeCapabilities({ providerId: "codex", versionText: "0.162.1", available: false })]) {
      const runtimeOptions = applyCodexRuntimeCapabilityDowngrades({ capabilities: cap, runtimeOptions: requested });
      expect(runtimeOptions).toMatchObject({ codexApprovalPolicy: "never", codexFileAccess: "workspace-write", codexNetworkAccess: false });
      const params = buildCodexTurnStartParams({ threadId: "t", prompt: "Work", cwd: "/tmp/repo", runtimeOptions });
      expect(params).not.toHaveProperty("approvalsReviewer");
      expect(takeCodexAutoReviewFallbackNotice({ requested, effective: runtimeOptions }))
        .toMatchObject({ type: "system", content: expect.stringContaining("auto-review is not available") });
    }
    const supported = applyCodexRuntimeCapabilityDowngrades({ capabilities: capabilities("0.162.1"), runtimeOptions: requested });
    expect(takeCodexAutoReviewFallbackNotice({ requested, effective: supported })).toBeNull();
    expect(takeCodexAutoReviewFallbackNotice({ requested: { codexApprovalPolicy: "untrusted" }, effective: {} })).toBeNull();
  });

  test("the version floor follows semver: prereleases of 0.162.1 are below it", () => {
    expect(capabilities("codex-cli 0.162.1").approval.autoClassifierPolicy).toBe(true);
    expect(capabilities("codex-cli 0.162.1-alpha.3").approval.autoClassifierPolicy).toBe(false);
    expect(capabilities("codex-cli 0.162.1-rc.1").approval.autoClassifierPolicy).toBe(false);
    expect(capabilities("codex-cli 0.162.2-alpha.1").approval.autoClassifierPolicy).toBe(true);
    expect(capabilities("codex-cli 0.163.0").approval.autoClassifierPolicy).toBe(true);
    // Other gates keep their release-only comparison.
    expect(capabilities("codex-cli 0.142.0-alpha.1").approval.appToolModes).not.toHaveLength(0);
  });

  test("without the reviewer, agent run Auto is exactly the Auto from before auto-review", async () => {
    const { resolveTurnPolicy } = await import("../src/lib/policy/turn-policy");
    for (const actor of [{ kind: "chat" as const }, { kind: "agent" as const, access: "full" as const }]) {
      for (const user of [{}, { codexFileAccess: "danger-full-access" as const }, { codexFileAccess: "workspace-write" as const, codexNetworkAccess: true }]) {
        const resolve = (options: ProviderRuntimeOptions) => {
          const policy = resolveTurnPolicy({ providerId: "codex", actor, options, root: "/tmp/repo" });
          return { ...options, ...policy.options };
        };
        const before = resolve({ ...user, codexApprovalPolicy: "never" });
        const now = resolve({ ...user, codexApprovalPolicy: "on-request", codexApprovalsReviewer: "auto_review" });
        expect(now).toMatchObject({ codexApprovalPolicy: "on-request", codexApprovalsReviewer: "auto_review", codexAutoApproveStaveLocalMcpTools: true });
        const fallback = applyCodexRuntimeCapabilityDowngrades({ capabilities: capabilities("0.162.0"), runtimeOptions: now })!;
        const { codexApprovalsReviewer, ...fallbackWithoutReviewer } = fallback;
        expect(codexApprovalsReviewer).toBeUndefined();
        expect(fallbackWithoutReviewer).toEqual(applyCodexRuntimeCapabilityDowngrades({ capabilities: capabilities("0.162.0"), runtimeOptions: before })!);
        const params = (runtimeOptions: ProviderRuntimeOptions) => ({
          start: buildCodexThreadStartParams({ cwd: "/tmp/repo", runtimeOptions }),
          resume: buildCodexThreadResumeParams({ threadId: "t", cwd: "/tmp/repo", runtimeOptions }),
          turn: buildCodexTurnStartParams({ threadId: "t", prompt: "Work", cwd: "/tmp/repo", runtimeOptions }),
        });
        expect(params(fallback)).toEqual(params(applyCodexRuntimeCapabilityDowngrades({ capabilities: capabilities("0.162.0"), runtimeOptions: before })!));
      }
    }
  });

  test("a runtime that refuses the reviewer falls back to never and resets the thread reviewer", async () => {
    const { codexRequirementsAllowAutoReview, isCodexAutoReviewInEffect, withoutCodexAutoReview } =
      await import("../electron/providers/codex-runtime-capabilities");
    expect(codexRequirementsAllowAutoReview({ requirements: null })).toBe(true);
    expect(codexRequirementsAllowAutoReview({})).toBe(true);
    expect(codexRequirementsAllowAutoReview({ requirements: { allowedApprovalsReviewers: null } })).toBe(true);
    expect(codexRequirementsAllowAutoReview({ requirements: { allowedApprovalsReviewers: ["user", "auto_review"] } })).toBe(true);
    expect(codexRequirementsAllowAutoReview({ requirements: { allowedApprovalsReviewers: ["user"] } })).toBe(false);
    expect(codexRequirementsAllowAutoReview({ requirements: { allowedApprovalsReviewers: ["guardian_subagent"] } })).toBe(false);
    expect(codexRequirementsAllowAutoReview({ requirements: { allowedApprovalPolicies: ["never", "untrusted"] } })).toBe(false);
    expect(isCodexAutoReviewInEffect(undefined)).toBe(true);
    expect(isCodexAutoReviewInEffect("auto_review")).toBe(true);
    expect(isCodexAutoReviewInEffect("guardian_subagent")).toBe(true);
    expect(isCodexAutoReviewInEffect("user")).toBe(false);
    const runtimeOptions = withoutCodexAutoReview({ ...requested, codexAutoApproveStaveLocalMcpTools: true }, true);
    expect(runtimeOptions).toEqual({ ...requested, codexApprovalPolicy: "never", codexApprovalsReviewer: "user", codexAutoApproveStaveLocalMcpTools: true });
    expect(buildCodexTurnStartParams({ threadId: "t", prompt: "Work", cwd: "/tmp/repo", runtimeOptions }))
      .toMatchObject({ approvalPolicy: "never", approvalsReviewer: "user" });
  });

  test("the fallback notice is announced once per key", async () => {
    const { takeCodexAutoReviewFallbackNotice } = await import("../electron/providers/codex-runtime-capabilities");
    const effective = { ...requested, codexApprovalPolicy: "never" as const, codexApprovalsReviewer: undefined };
    expect(takeCodexAutoReviewFallbackNotice({ requested, effective, key: "notice-run-1" })).not.toBeNull();
    expect(takeCodexAutoReviewFallbackNotice({ requested, effective, key: "notice-run-1" })).toBeNull();
    expect(takeCodexAutoReviewFallbackNotice({ requested, effective, key: "notice-run-2" })).not.toBeNull();
  });

  test("returning to ordinary turns resets a resumed thread to the user reviewer", () => {
    const runtimeOptions = applyCodexRuntimeCapabilityDowngrades({ capabilities: capabilities("0.162.1"), runtimeOptions: { codexApprovalPolicy: "untrusted" } });
    expect(buildCodexThreadResumeParams({ threadId: "t", cwd: "/tmp/repo", runtimeOptions })).toMatchObject({ approvalPolicy: "untrusted", approvalsReviewer: "user" });
    expect(applyCodexRuntimeCapabilityDowngrades({ capabilities: capabilities("0.162.1") }))
      .toEqual({ codexApprovalsReviewer: "user" });
    expect(applyCodexRuntimeCapabilityDowngrades({ capabilities: capabilities("0.145.0") })).toBeUndefined();
    const old = applyCodexRuntimeCapabilityDowngrades({ capabilities: capabilities("0.145.0"), runtimeOptions: { codexApprovalPolicy: "untrusted", codexApprovalsReviewer: "user" } });
    expect(old?.codexApprovalPolicy).toBe("untrusted");
    expect(old?.codexApprovalsReviewer).toBeUndefined();
  });

  test("secondary read-only execution cannot inherit auto-review", async () => {
    const { resolveCodexSecondaryRuntimeOptions } = await import("../electron/providers/codex-app-server-params");
    const runtimeOptions = resolveCodexSecondaryRuntimeOptions({ enabled: true, runtimeOptions: requested });
    expect(runtimeOptions).toMatchObject({ codexApprovalPolicy: "never", codexApprovalsReviewer: "user", codexFileAccess: "read-only", codexNetworkAccess: false });
    expect(buildCodexThreadStartParams({ cwd: "/tmp/repo", runtimeOptions: requested, isolated: true }).approvalsReviewer).toBe("user");
  });
});
