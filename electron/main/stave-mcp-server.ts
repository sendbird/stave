import { WorktreeCreationError } from "../../src/lib/git-worktree-creation";
import { randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import path from "node:path";
import { app } from "electron";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildStaveLocalMcpServerInstructions } from "./stave-mcp-server-instructions";
import { z } from "zod";
import {
  WORKSPACE_INFORMATION_RESOURCE_KINDS,
  type StaveLocalMcpConfig,
  type StaveLocalMcpManifest,
  type StaveLocalMcpRequestLog,
  type StaveLocalMcpRequestLogPage,
  type StaveLocalMcpRequestLogQuery,
  type StaveLocalMcpStatus,
} from "../../src/lib/local-mcp";
import {
  AutomationInformationResourceCreateInputSchema,
  AutomationUpsertInputSchema,
} from "../../src/lib/automations";
import { WORKSPACE_INFORMATION_RESET_SECTIONS } from "../../src/lib/workspace-information-reset";
import { WakeUpUpsertInputSchema } from "../../src/lib/supervision/wake-up-policy";
import {
  REPOSITORY_MEMORY_CONTENT_MAX_CHARS,
  RepositoryMemoryKindSchema,
} from "../../src/lib/repository-memory";
import { registerAgentRunTools } from "./stave-agent-run-tools";
import { registerPrTools } from "./stave-pr-tools";
import { taskWorkspaceSummary } from "./task-workspace-summary";
import { registerWorkspaceCleanupTools } from "./stave-workspace-cleanup-tools";
import { registerTaskTools } from "./stave-task-tools";
import { registerAgentDiscoveryTools } from "./stave-agent-discovery-tools";
import { searchTasks } from "../persistence/task-search";
import type { AgentRun } from "../../src/lib/agent-runs/domain";
import { getCustomAgents, areCustomAgentsSynced } from "./agents/agent-registry";
import { listAgents } from "../../src/lib/agents/library";
import { runningExternalAgentWorktrees } from "./ipc/external-sessions";
import { invokeHostService } from "./host-service-client";
import {
  blockAgentRunStage,
  requestAgentRunResources,
  getAgentRunForGrant,
  invokeAgentRun,
  reportAgentRunStage,
  waitForAgentRunEvent,
  runAgentWorkspaceScript,
} from "./agent-runs-service";
import { callerTaskId, resolveStaveMcpCaller, StaveMcpCallerError } from "./stave-mcp-caller";
import {
  buildInlineRenderToolResult,
  INLINE_RENDER_MAX_HEIGHT,
  INLINE_RENDER_MAX_HTML_CHARS,
  INLINE_RENDER_MAX_TITLE_CHARS,
  INLINE_RENDER_MIN_HEIGHT,
} from "../../src/lib/inline-render/inline-render";
import {
  INLINE_RENDER_MESSAGE_MAX_CHARS,
  INLINE_RENDER_MODEL_CONTEXT_MAX_BYTES,
} from "../../src/lib/inline-render/inline-render-interaction";
import { getInlineRenderStore } from "./inline-render/inline-render-service";
import {
  INLINE_RENDER_PREVIEW_DEFAULT_WIDTH,
  INLINE_RENDER_PREVIEW_MAX_CAPTURE_HEIGHT,
  INLINE_RENDER_PREVIEW_MAX_WIDTH,
  INLINE_RENDER_PREVIEW_MIN_WIDTH,
  INLINE_RENDER_PREVIEW_SLICE_HEIGHT,
} from "../../src/lib/inline-render/inline-render-preview";
import { previewInlineRenderHtml } from "./inline-render/inline-render-preview-service";
import { runStructuredViewTool, STRUCTURED_VIEW_TOOL_DESCRIPTION } from "./structured-view-tool";
import {
  readTurnGrantHeaders,
  type StaveTurnGrants,
} from "../providers/stave-turn-grants";
import {
  getStaveLocalMcpConfigPath,
  readStaveLocalMcpConfig,
  updateStaveLocalMcpConfig,
} from "./stave-mcp-config";
import {
  createAutomationInformationResource,
  createAutomation,
  listAutomationInformationReferences,
  listAutomations,
  removeAutomation,
  runAutomationNow,
  setAutomationEnabled,
  updateAutomation,
} from "./automation-service";
import {
  assertMcpAutomationEnabledChange,
  mcpAutomationCreateInput,
  mcpAutomationUpdateInput,
  McpRunTaskRuntimeOptionsSchema,
} from "./stave-mcp-autonomy-guards";
import { DelegatedTaskFollowUpArgsSchema, DelegateTaskToolInputSchema } from "../../src/lib/runs/delegated-task";
import { getDelegatedTaskCoordinator } from "./runs/delegated-task-coordinator-instance";
import {
  createWakeUp,
  getWakeUp,
  listWakeUps,
  pauseWakeUp,
  removeWakeUp,
  resumeWakeUp,
  updateWakeUp,
} from "./wake-up-service";
import { ensurePersistenceReady } from "./state";
import {
  addWorkspaceCustomField,
  addWorkspaceResource,
  addWorkspaceTodo,
  appendWorkspaceNotes,
  clearWorkspaceNotes,
  resetWorkspaceInformation,
  createWorkspace,
  forgetRepositoryMemory,
  getWorkspaceInformation,
  getTaskStatus,
  listKnownRepositories,
  listRepositoryMemories,
  listWorkspaceTasks,
  rememberRepositoryMemory,
  removeWorkspaceCustomField,
  removeWorkspaceResource,
  removeWorkspaceTodo,
  replaceWorkspaceNotes,
  registerRepository,
  respondUserInput,
  runTask,
  setWorkspaceCustomField,
  stopExternalTask,
  updateWorkspaceStorybookResourceAccess,
  updateWorkspaceTodo,
  writeWorkspacePlanFile,
} from "./stave-mcp-service";
import { registerBrowserTools } from "./browser/browser-tools";
import { getSecretRequestBroker } from "./browser/secret-request-service";
import {
  runSecretRequestTool,
  SECRET_REQUEST_TOOL_CONFIG,
} from "./browser/secret-request-tool";
import {
  getClaudeCodeMcpRegistrationStatus,
  syncClaudeCodeMcpRegistration,
} from "./claude-code-mcp";
import {
  STAVE_UNATTENDED_AUTOMATION_QUERY_PARAM,
  resolveStaveMcpStdioProxyScriptPath,
} from "./stave-local-mcp-manifest";
import {
  publishStaveLocalMcpManifest,
  readLivePrimaryStaveLocalMcpManifest,
  reclaimPrimaryStaveLocalMcpManifest,
  retractStaveLocalMcpManifest,
} from "./stave-local-mcp-manifest-store";
import { runWithUnattendedAutomationAuthorization } from "./browser/browser-security";
import {
  getCodexMcpRegistrationStatus,
  syncCodexMcpRegistration,
} from "./codex-mcp";
import { sanitizeMcpLogValue, truncateLogString } from "./stave-mcp-log-sanitizer";
import { listTrackerIssues, refreshTrackerIssues } from "./tracker-issues/service";
import {
  TRACKER_SOURCE_IDS,
  TRACKER_STATUS_CATEGORIES,
  type TrackerIssueListItem,
} from "../../src/lib/tracker-issues/types";

let httpServer: Server | null = null;
let manifestPaths: string[] = [];
let currentManifest: StaveLocalMcpManifest | null = null;

function toStructuredResult<T>(value: T) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(value, null, 2),
      },
    ],
    structuredContent: value,
  };
}

/** Rows a single `stave_list_tracker_issues` call returns when none is asked for. */
const DEFAULT_TRACKER_ISSUE_TOOL_LIMIT = 20;

function toTextResult(text: string) {
  return {
    content: [
      {
        type: "text" as const,
        text,
      },
    ],
  };
}

/**
 * One line per ticket rather than the cached row.
 *
 * A tracker row carries labels, links, nested assignees and four timestamps.
 * None of it helps a model answer "what should I pick up next", and twenty of
 * them serialized would cost more context than the answer is worth, so the
 * fields a person scans are flattened into a single line instead.
 */
function formatTrackerIssueLine(item: TrackerIssueListItem) {
  const { task } = item;
  // The newest link is the live one: a retry appends rather than replaces.
  const staveLink = item.staveLinks.at(-1);
  return [
    `${task.key} [${task.source}]`,
    task.status.raw,
    `priority ${task.priority.level}`,
    task.dueDate ? `due ${task.dueDate}` : "no due date",
    staveLink ? `stave run ${staveLink.state}` : "no stave run",
    `- ${task.title}`,
  ].join(" | ");
}

function resolveAuthToken(req: IncomingMessage, url: URL) {
  const authorization = req.headers.authorization?.trim() || "";
  if (authorization.toLowerCase().startsWith("bearer ")) {
    return authorization.slice("bearer ".length).trim();
  }
  const queryToken = url.searchParams.get("token")?.trim();
  return queryToken || "";
}

async function readJsonBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) {
    return undefined;
  }
  return JSON.parse(text) as unknown;
}

function writeJson(res: ServerResponse, statusCode: number, payload: unknown) {
  res.statusCode = statusCode;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(payload));
}

function getRpcSummary(body: unknown) {
  const item = Array.isArray(body) ? body[0] : body;
  if (!item || typeof item !== "object") {
    return {
      rpcMethod: null,
      rpcRequestId: null,
      toolName: null,
    };
  }

  const record = item as Record<string, unknown>;
  const rpcMethod = typeof record.method === "string" ? record.method : null;
  const rpcRequestId =
    record.id == null
      ? null
      : typeof record.id === "string" || typeof record.id === "number"
        ? String(record.id)
        : truncateLogString(JSON.stringify(sanitizeMcpLogValue(record.id)));
  const params =
    record.params && typeof record.params === "object"
      ? (record.params as Record<string, unknown>)
      : null;
  const toolName =
    rpcMethod === "tools/call" && params && typeof params.name === "string"
      ? params.name
      : null;

  return {
    rpcMethod,
    rpcRequestId,
    toolName,
  };
}

async function persistLocalMcpRequestLog(args: {
  httpMethod: string;
  path: string;
  body?: unknown;
  statusCode: number;
  durationMs: number;
  errorMessage?: string | null;
  createdAt?: string;
}) {
  const { rpcMethod, rpcRequestId, toolName } = getRpcSummary(args.body);
  try {
    const store = await ensurePersistenceReady();
    store.createLocalMcpRequestLog({
      log: {
        id: randomUUID(),
        httpMethod: args.httpMethod,
        path: args.path,
        rpcMethod,
        rpcRequestId,
        toolName,
        statusCode: args.statusCode,
        durationMs: Math.max(0, Math.round(args.durationMs)),
        requestPayload:
          args.body === undefined ? null : sanitizeMcpLogValue(args.body),
        errorMessage: args.errorMessage ?? null,
        createdAt: args.createdAt,
      },
    });
  } catch (error) {
    console.warn("[stave-mcp] failed to persist local MCP request log", error);
  }
}

export async function listStaveMcpRequestLogs(
  args?: StaveLocalMcpRequestLogQuery,
): Promise<StaveLocalMcpRequestLogPage> {
  const store = await ensurePersistenceReady();
  return store.listLocalMcpRequestLogs(args);
}

export async function getStaveMcpRequestLog(args: {
  id: string;
  includePayload?: boolean;
}): Promise<StaveLocalMcpRequestLog | null> {
  const store = await ensurePersistenceReady();
  return store.getLocalMcpRequestLog(args);
}

export async function clearStaveMcpRequestLogs() {
  const store = await ensurePersistenceReady();
  return store.clearLocalMcpRequestLogs();
}

function listenOnPort(server: Server, host: string, port: number) {
  return new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("error", onError);
      reject(error);
    };
    server.once("error", onError);
    server.listen({ host, port }, () => {
      server.off("error", onError);
      resolve();
    });
  });
}

/**
 * Compatibility copy in userData. The shared `~/.stave/local-mcp.json` and the
 * per-instance manifest are owned by the manifest store.
 */
function getManifestMirrorPaths() {
  return [path.join(app.getPath("userData"), "stave-local-mcp.json")];
}

async function writeManifest(manifest: StaveLocalMcpManifest) {
  manifestPaths = await publishStaveLocalMcpManifest(manifest, {
    paths: { mirrorPaths: getManifestMirrorPaths() },
  });
}

/**
 * Withdraw this instance's manifest. Cleanup must not depend on the mutable
 * `manifestPaths`, which starts empty and is only populated by a successful
 * `writeManifest` — a disabled-at-startup run would otherwise leave a previous
 * launch's manifest (and its dead port) on disk for consumers to pick up. The
 * store deletes shared copies only when this instance or a dead one owns them.
 */
async function removeManifestFiles() {
  await retractStaveLocalMcpManifest(process.pid, {
    paths: { mirrorPaths: getManifestMirrorPaths() },
  });
  manifestPaths = [];
}

/**
 * Registrations in user CLI configs point at one endpoint. When this instance
 * withdraws, keep an entry that belongs to another instance still running.
 */
async function releaseCliMcpRegistrations(args: {
  config: Pick<StaveLocalMcpConfig, "claudeCodeAutoRegister" | "codexAutoRegister">;
  phase: "remove" | "clear";
}) {
  const retainManifest = await readLivePrimaryStaveLocalMcpManifest().catch(() => null);
  const claudeRegistration = await syncClaudeCodeMcpRegistration({
    autoRegister: args.config.claudeCodeAutoRegister,
    manifest: null,
    retainManifest,
  });
  if (claudeRegistration.error) {
    console.warn(
      `[stave-mcp] failed to ${args.phase} Claude Code MCP registration`,
      claudeRegistration.error,
    );
  }
  const codexRegistration = await syncCodexMcpRegistration({
    autoRegister: args.config.codexAutoRegister,
    manifest: null,
    retainManifest,
  });
  if (codexRegistration.error) {
    console.warn(
      `[stave-mcp] failed to ${args.phase} Codex MCP registration`,
      codexRegistration.error,
    );
  }
}

async function syncCliMcpRegistrations(args: {
  config: Pick<StaveLocalMcpConfig, "claudeCodeAutoRegister" | "codexAutoRegister">;
  manifest: StaveLocalMcpManifest;
}) {
  const claudeRegistration = await syncClaudeCodeMcpRegistration({
    autoRegister: args.config.claudeCodeAutoRegister,
    manifest: args.manifest,
  });
  if (claudeRegistration.error) {
    console.warn(
      "[stave-mcp] failed to sync Claude Code MCP registration",
      claudeRegistration.error,
    );
  }
  const codexRegistration = await syncCodexMcpRegistration({
    autoRegister: args.config.codexAutoRegister,
    manifest: args.manifest,
  });
  if (codexRegistration.error) {
    console.warn(
      "[stave-mcp] failed to sync Codex MCP registration",
      codexRegistration.error,
    );
  }
}

/**
 * How often a running instance checks that the shared manifest still names a
 * live instance. Another Stave (a dev build, a second profile) can take the
 * shared file over and then exit or crash; without this, external CLIs stay
 * pointed at its dead port until this instance restarts.
 */
const PRIMARY_MANIFEST_RECLAIM_INTERVAL_MS = 15_000;
let primaryManifestReclaimTimer: ReturnType<typeof setInterval> | null = null;
let primaryManifestReclaimInFlight = false;

async function reclaimPrimaryManifestOnce() {
  const manifest = currentManifest;
  if (!manifest || primaryManifestReclaimInFlight) {
    return;
  }
  primaryManifestReclaimInFlight = true;
  try {
    const claim = await reclaimPrimaryStaveLocalMcpManifest(manifest);
    if (claim !== "reclaimed" || currentManifest !== manifest) {
      return;
    }
    console.log("[stave-mcp] reclaimed the shared Local MCP manifest", {
      url: manifest.url,
    });
    const config = await readStaveLocalMcpConfig();
    await syncCliMcpRegistrations({ config, manifest });
  } catch (error) {
    console.warn("[stave-mcp] failed to reclaim the shared Local MCP manifest", error);
  } finally {
    primaryManifestReclaimInFlight = false;
  }
}

function startPrimaryManifestReclaimLoop() {
  stopPrimaryManifestReclaimLoop();
  primaryManifestReclaimTimer = setInterval(() => {
    void reclaimPrimaryManifestOnce();
  }, PRIMARY_MANIFEST_RECLAIM_INTERVAL_MS);
  primaryManifestReclaimTimer.unref?.();
}

function stopPrimaryManifestReclaimLoop() {
  if (primaryManifestReclaimTimer) {
    clearInterval(primaryManifestReclaimTimer);
    primaryManifestReclaimTimer = null;
  }
}

function createToolServer(options?: {
  browserToolsEnabled?: boolean;
  turnGrants?: StaveTurnGrants;
}) {
  const turnGrants = options?.turnGrants ?? {};
  const server = new McpServer(
    {
      name: "stave-local-mcp",
      version: app.getVersion(),
    },
    {
      instructions: buildStaveLocalMcpServerInstructions({
        browserToolsEnabled: options?.browserToolsEnabled !== false,
      }),
    },
  );

  server.registerTool(
    "stave_list_repositories",
    {
      description:
        "List projects already registered in the local Stave desktop app.",
    },
    async () =>
      toStructuredResult({
        repositories: await listKnownRepositories(),
      }),
  );

  server.registerTool(
    "stave_list_tracker_issues",
    {
      description:
        "List the tracker tickets Stave has cached for the signed-in user. Read-only; optionally refreshes the cache from the configured sources first.",
      inputSchema: {
        source: z
          .enum(TRACKER_SOURCE_IDS)
          .optional()
          .describe("Limit the result to one tracker source."),
        statusCategories: z
          .array(z.enum(TRACKER_STATUS_CATEGORIES))
          .max(TRACKER_STATUS_CATEGORIES.length)
          .optional()
          .describe("Keep only tickets in these normalized status buckets."),
        search: z
          .string()
          .max(200)
          .optional()
          .describe("Case-insensitive match against the ticket key or title."),
        limit: z.number().int().min(1).max(100).optional(),
        refresh: z
          .boolean()
          .optional()
          .describe("Refresh from the tracker before reading the cache."),
      },
    },
    async ({ source, statusCategories, search, limit, refresh }) => {
      if (refresh) {
        await refreshTrackerIssues({ source });
      }
      const cached = listTrackerIssues({ source });
      const wanted =
        statusCategories && statusCategories.length > 0
          ? new Set(statusCategories)
          : null;
      const needle = search?.trim().toLowerCase() ?? "";
      const matched = cached.filter(({ task }) => {
        if (wanted && !wanted.has(task.status.category)) {
          return false;
        }
        if (needle.length === 0) {
          return true;
        }
        return (
          task.key.toLowerCase().includes(needle) ||
          task.title.toLowerCase().includes(needle)
        );
      });
      const shown = matched.slice(0, limit ?? DEFAULT_TRACKER_ISSUE_TOOL_LIMIT);
      if (shown.length === 0) {
        return toTextResult("No tracker issues matched.");
      }
      const header = `${shown.length} of ${matched.length} matching tracker issues (${cached.length} cached).`;
      return toTextResult(
        [header, ...shown.map(formatTrackerIssueLine)].join("\n"),
      );
    },
  );

  server.registerTool(
    "stave_register_repository",
    {
      description:
        "Register or refresh a local project in Stave and ensure its default workspace exists.",
      inputSchema: {
        repositoryPath: z
          .string()
          .min(1)
          .describe("Absolute or user-resolvable path to the repository root."),
        repositoryName: z
          .string()
          .optional()
          .describe("Optional display name override."),
        defaultBranch: z
          .string()
          .optional()
          .describe("Optional default branch override."),
      },
    },
    async ({ repositoryPath, repositoryName, defaultBranch }) =>
      toStructuredResult({
        repository: await registerRepository({
          repositoryPath,
          repositoryName,
          defaultBranch,
        }),
      }),
  );

  server.registerTool(
    "stave_create_workspace",
    {
      description:
        "Create a git worktree in a registered project. Stave tracks it under the calling task for cleanup. This starts no agent. For a managed subagent use stave_delegate_task when delegation is allowed. A branch collision returns an error code and an available branch suggestion when one can be determined.",
      inputSchema: {
        independent: z.boolean().optional().describe("Only when the user explicitly requests an independent workspace. Excludes it from task cleanup."),
        repositoryPath: z.string().min(1).describe("Project root path."),
        name: z
          .string()
          .min(1)
          .describe(
            "Workspace display name. Also used to derive the branch name.",
          ),
        mode: z
          .enum(["branch", "clean"])
          .default("branch")
          .describe(
            "`branch` creates from the base branch. `clean` starts a fresh branch at the repository's current HEAD.",
          ),
        fromBranch: z
          .string()
          .optional()
          .describe("Base branch to branch from when mode is `branch`."),
        fromBranchKind: z
          .enum(["local", "remote"])
          .optional()
          .describe(
            "Whether `fromBranch` should be treated as a local branch or a remote-tracking ref.",
          ),
        initCommand: z
          .string()
          .optional()
          .describe(
            "Optional post-create command to run inside the new workspace.",
          ),
        useRootNodeModulesSymlink: z
          .boolean()
          .optional()
          .describe(
            "Whether to link the root node_modules into the new workspace.",
          ),
      },
    },
    async (input) => {
      try {
        const caller = await resolveStaveMcpCaller(turnGrants);
        const { independent, ...options } = input;
        const origin = caller.kind === "turn" && caller.grant.workspaceId
          ? { parentTaskId: caller.grant.taskId, parentWorkspaceId: caller.grant.workspaceId,
              source: independent ? "independent" as const : "create" as const }
          : undefined;
        return toStructuredResult({ workspace: await createWorkspace({ ...options, origin }) });
      } catch (error) {
        if (error instanceof WorktreeCreationError) {
          return { ...toStructuredResult({ error: { ...error.failure, message: error.message } }), isError: true };
        }
        throw error;
      }
    },
  );

  server.registerTool(
    "stave_run_task",
    {
      description:
        "Create or continue a task in a workspace and start a provider turn for the given prompt. A new task starts independently. Use stave_delegate_task for a subagent linked to the calling task when delegation is allowed.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Target workspace id."),
        prompt: z
          .string()
          .min(1)
          .describe("User prompt to run inside the workspace."),
        taskId: z.string().optional().describe("Existing task id to continue."),
        title: z
          .string()
          .optional()
          .describe("Optional title when creating a new task."),
        provider: z
          .enum(["claude-code", "codex"])
          .optional()
          .describe("Provider to run. Defaults to `claude-code`."),
        // Typed and strict, so an unknown or misspelled key is an error rather
        // than silently dropped. Permission fields are not accepted at all: the
        // spawned turn takes its permissions from the user's settings and the
        // turn policy, never from the caller.
        runtimeOptions: McpRunTaskRuntimeOptionsSchema.optional().describe(
          "Optional non-permission runtime overrides (model, claudeEffort, codexReasoningEffort, ...). Permission fields are rejected; the task runs with the user's permission settings.",
        ),
      },
    },
    async ({ workspaceId, prompt, taskId, title, provider, runtimeOptions }) => {
      const caller = await resolveStaveMcpCaller(turnGrants);
      // A spawned turn runs on the calling turn's accounts; a model cannot pick another.
      const callerAccounts = caller.kind === "turn" ? caller.grant.accounts : undefined;
      const spawnedOptions = callerAccounts || runtimeOptions ? { ...runtimeOptions, ...callerAccounts } : undefined;
      return toStructuredResult({
        run: await runTask({
          workspaceId,
          prompt,
          taskId,
          title,
          provider,
          ...(spawnedOptions ? { runtimeOptions: spawnedOptions } : {}),
          // A spawned turn never runs with more autonomy than the turn that started it.
          ...(caller.kind === "turn" ? { spawnedBy: { taskId: caller.grant.taskId, autonomy: caller.grant.autonomy, agentMode: caller.grant.agentMode === true } } : {}),
        }),
      });
    },
  );

  registerPrTools(server, invokeHostService, async (id) => {
    const caller = await resolveStaveMcpCaller(turnGrants);
    const workspaceId = id ?? (caller.kind === "turn" ? caller.grant.workspaceId : undefined);
    if (!workspaceId) return undefined;
    const repositories = await listKnownRepositories();
    return repositories.flatMap(repository => repository.workspaces).find(workspace => workspace.id === workspaceId)?.path;
  });

  registerTaskTools(server, {
    search: async (args) => searchTasks(await ensurePersistenceReady(), args),
    list: listWorkspaceTasks,
    stop: stopExternalTask,
    caller: async () => {
      const caller = await resolveStaveMcpCaller(turnGrants);
      return caller.kind === "turn"
        ? { workspaceId: caller.grant.workspaceId, taskId: caller.grant.taskId }
        : null;
    },
  });

  registerAgentDiscoveryTools(server, {
    resolveCaller: () => resolveStaveMcpCaller(turnGrants),
    listAgents: () => ({
      agents: listAgents({ custom: getCustomAgents(), activeOnly: true }),
      savedAgentsReady: areCustomAgentsSynced(),
    }),
    listRuns: async (args) => {
      const result = await invokeAgentRun<{ agentRuns: AgentRun[] }>("list", args);
      if (!result.ok) throw new Error(result.message);
      return result.value.agentRuns;
    },
  });

  registerWorkspaceCleanupTools(server, {
    taskList: async (suggest) => {
      const taskId = callerTaskId(await resolveStaveMcpCaller(turnGrants));
      const result = await invokeHostService("workspace.cleanup-list", { taskId, runningAgentWorktrees: runningExternalAgentWorktrees() });
      if (suggest) await taskWorkspaceSummary(taskId, true);
      return result;
    },
    list: () => invokeHostService("workspace.cleanup-list", { runningAgentWorktrees: runningExternalAgentWorktrees() }),
    preview: (args) => invokeHostService("workspace.cleanup-preview", { ...args, runningAgentWorktrees: runningExternalAgentWorktrees() }),
    act: (args) => invokeHostService("workspace.cleanup-act", args),
    resolveCaller: () => resolveStaveMcpCaller(turnGrants),
    restore: (args) => invokeHostService("workspace.cleanup-restore-from-mcp", args),
    tidy: (args) => invokeHostService("workspace.cleanup-tidy", args),
  });

  registerAgentRunTools(server, options?.turnGrants ?? {}, {
    getAgentRunForGrant,
    reportAgentRunStage,
    blockAgentRunStage,
    requestAgentRunResources,
    waitForAgentRunEvent,
    runAgentWorkspaceScript,
  });

  server.registerTool(
    "stave_delegate_task",
    {
      description:
        "Start a subagent: a durable Stave task doing part of this task's work, optionally on the other provider. In a Stave turn only `prompt` is required; the host fills in this task, workspace, provider and effort, and refuses another task's id. For a second opinion, review or research use `access: \"read-only\"`: parallel here, no edits or approvals, answer in `child.result`. Writers get their own worktree. Later answers arrive next turn under Subagent results. The same call returns the same subagent. Subagents do the work themselves and do not delegate further unless their task asks for it; this limits them, not you. Never poll running delegations or wait in loops (sleep or repeated status calls); use the provided wait/wake mechanism. Mention tasks and workspaces by links, never bare titles or ids. Request user-only secrets, tokens or logins through the existing user-input or secret path, never in chat text. When the user may read the subagent's answer, pass `userLanguage`.",
      inputSchema: DelegateTaskToolInputSchema.shape,
    },
    async (input) => {
      const caller = await resolveStaveMcpCaller(turnGrants);
      return toStructuredResult({
        delegation: await getDelegatedTaskCoordinator().delegateFromTool(
          input,
          caller.kind === "turn"
            ? { taskId: caller.grant.taskId, workspaceId: caller.grant.workspaceId, turnId: caller.grant.turnId, providerId: caller.grant.providerId,
                ...(caller.grant.agentRunId ? { agentRunId: caller.grant.agentRunId } : {}),
                ...(caller.grant.accounts ? { accounts: caller.grant.accounts } : {}) }
            : undefined,
        ),
      });
    },
  );

  server.registerTool(
    "stave_list_delegated_tasks",
    {
      description:
        "List this task's subagents with identity, phase, terminal reason and bounded answer. Never returns a subagent's transcript.",
      inputSchema: {
        parentTaskId: z.string().min(1).optional().describe("Omit inside a Stave turn: the calling task is used."),
        includeFinished: z
          .boolean()
          .optional()
          .describe(
            "Include delegations that already ended. Defaults to true.",
          ),
      },
    },
    async ({ parentTaskId, includeFinished }) =>
      toStructuredResult({
        children: await getDelegatedTaskCoordinator().list({
          parentTaskId: callerTaskId(await resolveStaveMcpCaller(turnGrants), parentTaskId),
          includeFinished: includeFinished ?? true,
        }),
      }),
  );

  server.registerTool(
    "stave_stop_delegated_task",
    {
      description:
        "Stop a subagent. The ledger row is cancelled durably; the subagent's task is asked to stop as a best effort.",
      inputSchema: {
        parentTaskId: z.string().min(1).optional().describe("Omit inside a Stave turn: the calling task is used."),
        delegationKey: z
          .string()
          .min(1)
          .describe("The delegation key used when the child was created."),
        reason: z.string().optional().describe("Short reason for the stop."),
      },
    },
    async (input) =>
      toStructuredResult({
        stop: await getDelegatedTaskCoordinator().stop({
          ...input,
          parentTaskId: callerTaskId(await resolveStaveMcpCaller(turnGrants), input.parentTaskId),
        }),
      }),
  );

  server.registerTool(
    "stave_follow_up_delegated_task",
    {
      description: "Continue an open subagent with a bounded follow-up, including a supervised subagent whose stage stopped for its manager (the reply continues that stage within its admitted permissions). Read stave_list_delegated_tasks first and pass its exact identity as expected. Permissions are selected explicitly for this turn. A stale identity is rejected; do not retry with a guessed identity.",
      inputSchema: { ...DelegatedTaskFollowUpArgsSchema.shape, parentTaskId: DelegatedTaskFollowUpArgsSchema.shape.parentTaskId.optional() },
    },
    async (input) => {
      const caller = await resolveStaveMcpCaller(turnGrants);
      return toStructuredResult({
        followUp: await getDelegatedTaskCoordinator().followUp(DelegatedTaskFollowUpArgsSchema.parse({
          ...input,
          parentTaskId: callerTaskId(caller, input.parentTaskId),
        }), caller.kind === "turn" ? { accounts: caller.grant.accounts, waitForAccountAnswer: true,
          callerProviderId: caller.grant.providerId === "codex" || caller.grant.providerId === "claude-code" ? caller.grant.providerId : undefined } : {}),
      });
    },
  );

  server.registerTool(
    "stave_get_task",
    {
      description: "Read the current persisted task state from Stave.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        turnId: z.string().min(1).optional().describe("Read the answer from this specific turn."),
        taskId: z.string().min(1).describe("Task id."),
      },
    },
    async ({ workspaceId, taskId, turnId }) =>
      toStructuredResult({
        task: await getTaskStatus({
          workspaceId,
          taskId,
          turnId,
        }),
      }),
  );

  server.registerTool(
    "stave_list_wake_ups",
    {
      description:
        "List check-back schedules and their waiting, paused, or stopped state. A check-back schedule resumes an existing task in the same session; it never creates a task.",
      inputSchema: {
        workspaceId: z
          .string()
          .min(1)
          .optional()
          .describe("Limit the list to one workspace."),
      },
    },
    async ({ workspaceId }) =>
      toStructuredResult(
        { ...await listWakeUps(workspaceId ? { workspaceId } : {}) },
      ),
  );

  server.registerTool(
    "stave_get_wake_up",
    {
      description:
        "Read one check-back schedule with its recent occurrences, including why an occurrence fired, deferred, or was skipped. A pull request watch also reports the pull request it follows and what its last check saw.",
      inputSchema: {
        id: z.string().min(1).describe("Check-back schedule id."),
      },
    },
    async ({ id }) => toStructuredResult(await getWakeUp({ id })),
  );

  server.registerTool(
    "stave_create_wake_up",
    {
      description:
        "Attach a check-back schedule to an existing task so it resumes in the same session — on a cadence, when its subagents finish, or when its pull request needs fixing. Use a pull_request trigger with `events` from checks_failed, merge_conflict and review_comments to watch the pull request of the task's workspace branch: Stave reads it every 2 minutes and wakes the task once per new failure (failing checks with their links, a conflict with the base, new comments in unresolved review threads), always after any running turn, and stops when the pull request merges or closes. Use a schedule trigger for other standing checks, and a completion trigger to pick a task back up when its subagents return. A task has one check-back schedule. To start a NEW task on a schedule each time, create a start-a-task schedule (stave_create_automation) instead.",
      inputSchema: {
        input: WakeUpUpsertInputSchema.describe(
          "Check-back schedule definition. `taskId` must name a task that already exists. A completion or pull_request trigger without `maxOccurrences` is capped by default so the chain cannot recurse forever.",
        ),
      },
    },
    async ({ input }) =>
      toStructuredResult({
        wakeUp: await createWakeUp(input),
      }),
  );

  server.registerTool(
    "stave_update_wake_up",
    {
      description:
        "Replace a check-back schedule's prompt, trigger (for example a pull request watch's events — what it already reported stays reported), expiry, or occurrence cap. This also re-accepts the task's current provider and model, clearing a pause caused by a runtime change.",
      inputSchema: {
        id: z.string().min(1).describe("Check-back schedule id."),
        input: WakeUpUpsertInputSchema.describe(
          "Complete next check-back schedule definition. It must target the same task.",
        ),
      },
    },
    async ({ id, input }) =>
      toStructuredResult({
        wakeUp: await updateWakeUp({ id, input }),
      }),
  );

  server.registerTool(
    "stave_set_wake_up_paused",
    {
      description:
        "Pause or resume a check-back schedule without deleting it. Resuming schedules the next occurrence from now, and is refused for one that already stopped.",
      inputSchema: {
        id: z.string().min(1).describe("Check-back schedule id."),
        paused: z
          .boolean()
          .describe("True to pause the schedule, false to resume it."),
      },
    },
    async ({ id, paused }) =>
      toStructuredResult({
        wakeUp: paused
          ? await pauseWakeUp({ id })
          : await resumeWakeUp({ id }),
      }),
  );

  server.registerTool(
    "stave_remove_wake_up",
    {
      description:
        "Delete a check-back schedule and its occurrence history. The task itself is untouched.",
      inputSchema: {
        id: z.string().min(1).describe("Check-back schedule id."),
      },
    },
    async ({ id }) => toStructuredResult(await removeWakeUp({ id })),
  );

  server.registerTool(
    "stave_list_automations",
    {
      description:
        "List saved start-a-task schedules (automations) and their recent run history so an agent can inspect existing specs before creating, updating, or deleting them.",
    },
    async () =>
      toStructuredResult({
        automations: await listAutomations(),
      }),
  );

  server.registerTool(
    "stave_create_automation",
    {
      description:
        "Create a saved start-a-task schedule (automation) from a complete spec. Use this when a user asks the AI to set up a recurring Claude or Codex workflow. It is saved paused: tell the user to turn it on in Schedules. Unattended and bypass settings are rejected.",
      inputSchema: {
        input: AutomationUpsertInputSchema.describe("Complete automation spec."),
      },
    },
    async ({ input }) =>
      toStructuredResult({
        automation: await createAutomation(mcpAutomationCreateInput(input)),
      }),
  );

  server.registerTool(
    "stave_update_automation",
    {
      description:
        "Replace an existing Stave automation spec by id. Use this after listing automations and selecting the target automation to edit.",
      inputSchema: {
        id: z.string().min(1).describe("Automation id."),
        input: AutomationUpsertInputSchema.describe(
          "Complete next automation spec that should replace the saved one.",
        ),
      },
    },
    async ({ id, input }) =>
      toStructuredResult({
        automation: await updateAutomation({
          id,
          input: mcpAutomationUpdateInput(
            input,
            (await listAutomations()).automations.find((automation) => automation.id === id),
          ),
        }),
      }),
  );

  server.registerTool(
    "stave_remove_automation",
    {
      description:
        "Delete a saved Stave automation by id. This removes the automation definition and its automation-history entries, but not the task conversations created by earlier runs.",
      inputSchema: {
        id: z.string().min(1).describe("Automation id."),
      },
    },
    async ({ id }) =>
      toStructuredResult({
        result: await removeAutomation({
          id,
        }),
      }),
  );

  server.registerTool(
    "stave_set_automation_enabled",
    {
      description:
        "Pause a saved Stave automation without deleting it. Only the user can turn an automation back on.",
      inputSchema: {
        id: z.string().min(1).describe("Automation id."),
        enabled: z
          .boolean()
          .describe("Whether the automation should remain scheduled."),
      },
    },
    async ({ id, enabled }) => {
      assertMcpAutomationEnabledChange(enabled);
      return toStructuredResult({
        automation: await setAutomationEnabled({
          id,
          enabled,
        }),
      });
    },
  );

  server.registerTool(
    "stave_run_automation_now",
    {
      description:
        "Trigger an immediate manual run for a saved Stave automation by id.",
      inputSchema: {
        id: z.string().min(1).describe("Automation id."),
      },
    },
    async ({ id }) =>
      toStructuredResult({
        run: await runAutomationNow({
          id,
        }),
      }),
  );

  server.registerTool(
    "stave_list_automation_information_references",
    {
      description:
        "List attachable Information panel references for the target workspace so an agent can reuse notes, todos, and linked resources in an automation spec.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
      },
    },
    async ({ workspaceId }) =>
      toStructuredResult({
        options: await listAutomationInformationReferences({
          workspaceId,
        }),
      }),
  );

  server.registerTool(
    "stave_create_automation_information_resource",
    {
      description:
        "Create a new Information panel item and return the automation attachment reference for it. Use this when the requested automation spec needs notes, todos, or linked resources that do not exist yet.",
      inputSchema: {
        input: AutomationInformationResourceCreateInputSchema.describe(
          "Information resource payload to create and attach to an automation.",
        ),
      },
    },
    async ({ input }) =>
      toStructuredResult({
        result: await createAutomationInformationResource(input),
      }),
  );

  server.registerTool(
    "stave_get_workspace_information",
    {
      description:
        "Read the current workspace information shown in Stave's Information panel.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
      },
    },
    async ({ workspaceId }) =>
      toStructuredResult({
        workspace: await getWorkspaceInformation({ workspaceId }),
      }),
  );

  server.registerTool(
    "stave_replace_workspace_notes",
    {
      description:
        "Replace the workspace notes block in Stave's Information panel.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        notes: z.string().describe("Complete notes text to store."),
      },
    },
    async ({ workspaceId, notes }) =>
      toStructuredResult({
        result: await replaceWorkspaceNotes({
          workspaceId,
          notes,
        }),
      }),
  );

  server.registerTool(
    "stave_append_workspace_notes",
    {
      description:
        "Append text to the workspace notes block in Stave's Information panel.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        text: z.string().min(1).describe("Text to append."),
      },
    },
    async ({ workspaceId, text }) =>
      toStructuredResult({
        result: await appendWorkspaceNotes({
          workspaceId,
          text,
        }),
      }),
  );

  server.registerTool(
    "stave_write_plan_file",
    {
      description:
        "Write or replace one markdown plan file in this workspace's plan store, .stave/context/plans/<fileName>, which Stave lists in the Information panel. Works under read-only permissions, where file edit tools are blocked; it writes nothing else. Name it <taskIdPrefix>_<timestamp>.md. Your reply must still state the conclusion and recommended actions; the file holds the long form.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        fileName: z
          .string()
          .min(4)
          .max(163)
          .describe("Plain file name ending in .md, for example 33a56855_2026-10-04T09-30-00.md. No directories."),
        content: z.string().min(1).max(200_000).describe("Markdown content of the plan."),
      },
    },
    async ({ workspaceId, fileName, content }) =>
      toStructuredResult({
        result: await writeWorkspacePlanFile({ workspaceId, fileName, content }),
      }),
  );

  server.registerTool(
    "stave_render_html",
    {
      description: [
        "Show an HTML page inline in this conversation: a diagram, a bespoke comparison layout, a UI mockup, or an interactive page the user should see rather than read as text. Use it without being asked when your reply explains a flow, architecture, or UI layout, or compares 3+ options in a layout a plain table cannot carry; keep short answers, code, and plain lists as text. For data (a table, numbers across groups or over time, headline metrics, a timeline or a heatmap), use stave_show_view instead: Stave draws it natively from a JSON spec, with no page to write or preview. Call it before your final reply and refer to it there; never paste the HTML into the reply.",
        "The page runs in a sandboxed frame with scripts allowed. It cannot reach Stave or the workspace files, and it cannot show alerts or open windows; links open in the user's browser.",
        `Two calls let a page talk back, both returning promises. window.stave.sendMessage(text) asks to send text (up to ${INLINE_RENDER_MESSAGE_MAX_CHARS} characters) as the user's next message: call it only from a click or key press, because Stave shows the user the exact text and sends it only if they confirm (the promise rejects if they decline); it waits in the queue if you are still working. window.stave.updateModelContext(value) stores a string or small JSON value (up to ${INLINE_RENDER_MODEL_CONTEXT_MAX_BYTES / 1024} KB) describing the page's state, such as the user's selection; each call replaces the last, and you receive it with the user's next message as untrusted page data. Use it for state the user's next message may refer to, not for instructions to yourself.`,
        "Network access follows the user's setting: open, a CDN allowlist (cdn.jsdelivr.net, unpkg.com, cdnjs.cloudflare.com, esm.sh, Google Fonts), or none. Prefer inline data and small inline scripts so the page works with no network.",
        `Style with the host theme variables (--background, --foreground, --card, --muted, --muted-foreground, --border, --primary, --accent, --destructive, --success, --warning, --chart-1 to --chart-5, --radius, --font-sans, --font-mono, and the matching -foreground pairs); <html> has class "dark" in dark mode. Keep the page background transparent, use fluid widths (the frame is the chat column), avoid 100vh, and let content set the height (the frame grows to fit, up to ${INLINE_RENDER_MAX_HEIGHT}px).`,
        "Stave shows your title above the page and frames it, and the body already has 16-24px of padding: do not add an outer card, border, page background, banner title, or fixed max-width, and set body padding yourself only to change that space (0 for edge-to-edge content).",
        "Body text is already 14px like the chat around it; keep it, and keep every label, axis tick, and badge at 12px or larger.",
        "You cannot see the page, so check it with stave_preview_html first: it returns screenshots, the height, and console errors without showing anything to the user.",
      ].join(" "),
      inputSchema: {
        html: z
          .string()
          .min(1)
          .max(INLINE_RENDER_MAX_HTML_CHARS)
          .describe("A self-contained HTML document or fragment, with its CSS and scripts inline."),
        title: z
          .string()
          .min(1)
          .max(INLINE_RENDER_MAX_TITLE_CHARS)
          .describe("Short title shown above the page."),
        height: z
          .number()
          .int()
          .min(INLINE_RENDER_MIN_HEIGHT)
          .max(INLINE_RENDER_MAX_HEIGHT)
          .optional()
          .describe("Frame height in CSS pixels until the page reports its own; defaults to 360."),
      },
    },
    async ({ html, title, height }) => {
      const caller = await resolveStaveMcpCaller(turnGrants);
      if (caller.kind !== "turn") {
        throw new StaveMcpCallerError(
          "stave_render_html shows a page in a Stave conversation, so it only works inside a Stave task turn.",
        );
      }
      const reference = await getInlineRenderStore().publish({
        workspaceId: caller.grant.workspaceId,
        taskId: caller.grant.taskId,
        turnId: caller.grant.turnId,
        html,
        title,
        ...(height === undefined ? {} : { height }),
      });
      return toStructuredResult(buildInlineRenderToolResult(reference));
    },
  );

  server.registerTool(
    "stave_show_view",
    {
      description: STRUCTURED_VIEW_TOOL_DESCRIPTION,
      inputSchema: {
        view: z
          .record(z.string(), z.unknown())
          .describe(
            'One view: {"type": "table" | "chart" | "stats" | "timeline" | "heatmap", "title"?, "summary"?, ...the fields its type takes}.',
          ),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ view }) => {
      const caller = await resolveStaveMcpCaller(turnGrants);
      if (caller.kind !== "turn") {
        throw new StaveMcpCallerError(
          "stave_show_view shows a view in a Stave conversation, so it only works inside a Stave task turn.",
        );
      }
      return runStructuredViewTool(view);
    },
  );

  server.registerTool(
    "stave_preview_html",
    {
      description: [
        "Check an HTML page before you show it with stave_render_html. Stave renders it offscreen exactly as the conversation would (same sandbox and CSP, the user's network setting and theme) and returns what you cannot otherwise see; nothing is shown to the user or saved.",
        `The result is a JSON summary, then screenshots of up to ${INLINE_RENDER_PREVIEW_MAX_CAPTURE_HEIGHT}px of the page from top to bottom, in slices of up to ${INLINE_RENDER_PREVIEW_SLICE_HEIGHT}px. The summary gives contentHeight, frameHeight (the height the conversation frame will take), capturedHeight, console errors and warnings with line numbers in your HTML, failed requests, blocked navigations, and notes on layout problems.`,
        "Fix what it reports, preview again if you changed much, then call stave_render_html with the same HTML. A preview takes a few seconds; at most two run at once.",
      ].join(" "),
      inputSchema: {
        html: z
          .string()
          .min(1)
          .max(INLINE_RENDER_MAX_HTML_CHARS)
          .describe("The page you plan to show with stave_render_html."),
        width: z
          .number()
          .int()
          .min(INLINE_RENDER_PREVIEW_MIN_WIDTH)
          .max(INLINE_RENDER_PREVIEW_MAX_WIDTH)
          .optional()
          .describe(
            `Viewport width in CSS pixels; defaults to ${INLINE_RENDER_PREVIEW_DEFAULT_WIDTH}, a typical chat column. Try ${INLINE_RENDER_PREVIEW_MIN_WIDTH} to check a narrow one.`,
          ),
        appearance: z
          .enum(["light", "dark"])
          .optional()
          .describe("Theme to render with; defaults to the one the user has on screen now."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ html, width, appearance }) => {
      const caller = await resolveStaveMcpCaller(turnGrants);
      if (caller.kind !== "turn") {
        throw new StaveMcpCallerError(
          "stave_preview_html checks a page for a Stave conversation, so it only works inside a Stave task turn.",
        );
      }
      return previewInlineRenderHtml({
        html,
        ...(width === undefined ? {} : { width }),
        ...(appearance === undefined ? {} : { appearance }),
      });
    },
  );

  server.registerTool(
    "stave_remember",
    {
      description:
        "Curate reusable project knowledge. New saves require the user to enable Collect project memory in Settings > Projects > Memory; it is off by default. Do not ask to enable it repeatedly or work around disabled collection. Search stave_list_repository_memories first. Pass memoryId to replace or consolidate an existing memory, including a candidate; forget superseded ids. Save durable user corrections, non-obvious conventions or verified pitfalls, never completion logs, temporary status, or facts easily read from code. Default contextual memories are recalled only for matching requests. Reserve core for at most three short project-wide essentials. AGENTS.md and current user instructions win.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id (scopes the project)."),
        kind: RepositoryMemoryKindSchema.describe(
          "decision | convention | gotcha | fact",
        ),
        memoryId: z.string().min(1).optional().describe("Existing memory to revise or promote, scoped to this project."),
        recallMode: z.enum(["contextual", "core"]).optional().describe("contextual by default; core is reserved for project-wide essentials."),
        content: z
          .string()
          .min(1)
          .max(REPOSITORY_MEMORY_CONTENT_MAX_CHARS)
          .describe(
            `One short sentence, at most ${REPOSITORY_MEMORY_CONTENT_MAX_CHARS} characters.`,
          ),
        taskId: z
          .string()
          .min(1)
          .optional()
          .describe("Calling task id, recorded as provenance."),
      },
    },
    async ({ workspaceId, kind, content, taskId, memoryId, recallMode }) =>
      toStructuredResult({
        result: await rememberRepositoryMemory({
          workspaceId,
          kind,
          content,
          taskId,
          memoryId,
          recallMode,
        }),
      }),
  );

  server.registerTool(
    "stave_list_repository_memories",
    {
      description:
        "Search project memory on demand before saving or when earlier decisions matter. Returns at most 12 entries, ids, recall modes and nextOffset; pass nextOffset as offset for another page. Candidates are unreviewed extraction, not established knowledge. Verify them against evidence before promoting with stave_remember. Consolidate related entries by rewriting one id and forgetting superseded ids.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id (scopes the project)."),
        query: z.string().trim().max(500).optional().describe("Topic, symbol or keywords; omit to browse."),
        recallMode: z.enum(["candidate", "contextual", "core"]).optional(),
        offset: z.number().int().min(0).max(100_000).optional(),
      },
    },
    async ({ workspaceId, query, recallMode, offset }) =>
      toStructuredResult({
        result: await listRepositoryMemories({ workspaceId, query, recallMode, offset }),
      }),
  );

  server.registerTool(
    "stave_forget",
    {
      description:
        "Forget (soft-delete) a project memory by id. Get ids from `stave_list_repository_memories` or from a `stave_remember` result; a forgotten fact is not re-added by automatic extraction.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id (scopes the project)."),
        memoryId: z.string().min(1).describe("Project memory id."),
      },
    },
    async ({ workspaceId, memoryId }) =>
      toStructuredResult({
        result: await forgetRepositoryMemory({ workspaceId, memoryId }),
      }),
  );

  server.registerTool(
    "stave_clear_workspace_notes",
    {
      description:
        "Clear the workspace notes block in Stave's Information panel.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
      },
    },
    async ({ workspaceId }) =>
      toStructuredResult({
        result: await clearWorkspaceNotes({
          workspaceId,
        }),
      }),
  );

  server.registerTool(
    "stave_reset_workspace_information",
    {
      description:
        "Clears the Information panel for a new piece of work; plan files move to an archive folder; requires user approval. Omit sections to reset every section and the plan files.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        sections: z
          .array(z.enum([...WORKSPACE_INFORMATION_RESET_SECTIONS, "plans"]))
          .min(1)
          .optional()
          .describe(
            "Sections to reset (todo, note, direction, github, jira, crane, confluence, storybook, amplify, slack, figma, custom, plans). Defaults to all.",
          ),
      },
    },
    async ({ workspaceId, sections }) =>
      toStructuredResult({
        result: await resetWorkspaceInformation({ workspaceId, sections }),
      }),
  );

  server.registerTool(
    "stave_add_workspace_todo",
    {
      description: "Add a todo item to the workspace Information panel.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        text: z.string().min(1).describe("Todo text."),
      },
    },
    async ({ workspaceId, text }) =>
      toStructuredResult({
        result: await addWorkspaceTodo({
          workspaceId,
          text,
        }),
      }),
  );

  server.registerTool(
    "stave_update_workspace_todo",
    {
      description: "Update an existing workspace todo item.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        todoId: z.string().min(1).describe("Todo id."),
        text: z.string().optional().describe("Updated todo text."),
        completed: z.boolean().optional().describe("Optional completion flag."),
        status: z
          .enum(["pending", "in_progress", "completed"])
          .optional()
          .describe(
            "Optional progress status: pending, in_progress, or completed.",
          ),
      },
    },
    async ({ workspaceId, todoId, text, completed, status }) =>
      toStructuredResult({
        result: await updateWorkspaceTodo({
          workspaceId,
          todoId,
          text,
          completed,
          status,
        }),
      }),
  );

  server.registerTool(
    "stave_remove_workspace_todo",
    {
      description: "Remove a workspace todo item.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        todoId: z.string().min(1).describe("Todo id."),
      },
    },
    async ({ workspaceId, todoId }) =>
      toStructuredResult({
        result: await removeWorkspaceTodo({
          workspaceId,
          todoId,
        }),
      }),
  );

  server.registerTool(
    "stave_add_workspace_resource",
    {
      description:
        'Add a Jira issue, Crane issue, PR, Confluence page, Storybook resource, Slack thread, Figma resource, or AWS Amplify deploy URL to the workspace Information panel. Fields the call leaves out are read from the URL where it carries them (issue key, title, Confluence space, Figma node, Slack channel, Amplify branch). Crane task links use kind `crane`: Crane keys such as `CRN-42` look like Jira keys, and a Crane URL sent as kind `jira` is filed under Crane (the result sets `kind: "crane"` and `reroutedFrom: "jira"`). Idempotent: a resource already registered under the same canonical identity (e.g. Jira issue key, Crane host and key, PR number, normalized URL) is merged into the existing entry (the result sets `deduplicated: true`).',
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        kind: z
          .enum(WORKSPACE_INFORMATION_RESOURCE_KINDS)
          .describe("Resource kind."),
        url: z.string().url().describe("Resource URL."),
        title: z
          .string()
          .optional()
          .describe(
            "Optional display title. For kind=`amplify`, the branch/environment label.",
          ),
        issueKey: z
          .string()
          .optional()
          .describe("Issue key when kind=`jira` or kind=`crane`."),
        status: z
          .string()
          .optional()
          .describe("Optional status, used by Jira, Crane and PR links."),
        note: z
          .string()
          .optional()
          .describe("Optional note stored with the link."),
        nodeId: z.string().optional().describe("Optional Figma node id."),
        channelName: z
          .string()
          .optional()
          .describe("Optional Slack channel label."),
        spaceKey: z
          .string()
          .optional()
          .describe("Optional Confluence space key."),
        storybookAccessKind: z
          .enum(["unknown", "public", "requires_github_auth"])
          .optional()
          .describe("Optional Storybook access classification."),
        storybookExternalRepo: z
          .string()
          .optional()
          .describe("Optional GitHub owner/repo that backs the Storybook."),
        storybookReadableVia: z
          .enum(["unknown", "web", "github_cli"])
          .optional()
          .describe("Optional route an agent should use to read Storybook."),
        storybookSourceHint: z
          .string()
          .optional()
          .describe("Optional source or artifact hint for the Storybook."),
      },
    },
    async (input) =>
      toStructuredResult({
        result: await addWorkspaceResource(input),
      }),
  );

  server.registerTool(
    "stave_remove_workspace_resource",
    {
      description:
        "Remove a linked Jira issue, Crane issue, PR, Confluence page, Storybook resource, Slack thread, Figma resource, or AWS Amplify deploy URL from the workspace Information panel.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        kind: z
          .enum(WORKSPACE_INFORMATION_RESOURCE_KINDS)
          .describe("Resource kind."),
        itemId: z.string().min(1).describe("Stored resource id."),
      },
    },
    async ({ workspaceId, kind, itemId }) =>
      toStructuredResult({
        result: await removeWorkspaceResource({
          workspaceId,
          kind,
          itemId,
        }),
      }),
  );

  server.registerTool(
    "stave_add_workspace_custom_field",
    {
      description: "Add a custom field to the workspace Information panel.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        fieldType: z
          .enum([
            "text",
            "textarea",
            "number",
            "boolean",
            "date",
            "url",
            "single_select",
          ])
          .describe("Custom field type."),
        label: z.string().min(1).describe("Field label."),
        value: z
          .union([z.string(), z.number(), z.boolean(), z.null()])
          .optional()
          .describe("Optional initial field value."),
        options: z
          .array(z.string())
          .optional()
          .describe("Allowed options when fieldType=`single_select`."),
      },
    },
    async ({ workspaceId, fieldType, label, value, options }) =>
      toStructuredResult({
        result: await addWorkspaceCustomField({
          workspaceId,
          fieldType,
          label,
          value,
          options,
        }),
      }),
  );

  server.registerTool(
    "stave_set_workspace_custom_field",
    {
      description:
        "Update an existing workspace custom field value, label, or select options.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        fieldId: z.string().min(1).describe("Field id."),
        value: z
          .union([z.string(), z.number(), z.boolean(), z.null()])
          .optional()
          .describe("Updated field value."),
        label: z.string().optional().describe("Updated field label."),
        options: z
          .array(z.string())
          .optional()
          .describe("Updated options when the field is a single select."),
      },
    },
    async ({ workspaceId, fieldId, value, label, options }) =>
      toStructuredResult({
        result: await setWorkspaceCustomField({
          workspaceId,
          fieldId,
          value,
          label,
          options,
        }),
      }),
  );

  server.registerTool(
    "stave_remove_workspace_custom_field",
    {
      description:
        "Remove a custom field from the workspace Information panel.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        fieldId: z.string().min(1).describe("Field id."),
      },
    },
    async ({ workspaceId, fieldId }) =>
      toStructuredResult({
        result: await removeWorkspaceCustomField({
          workspaceId,
          fieldId,
        }),
      }),
  );

  server.registerTool(
    "stave_update_workspace_storybook_resource_access",
    {
      description:
        "Attach access metadata such as GitHub owner/repo to an existing Storybook resource when direct URL reading requires authentication.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        resourceId: z
          .string()
          .optional()
          .describe("Stored Storybook resource id."),
        url: z
          .string()
          .optional()
          .describe("Stored Storybook URL, used when resource id is unknown."),
        accessKind: z
          .enum(["unknown", "public", "requires_github_auth"])
          .optional()
          .describe("Storybook access classification."),
        externalRepo: z
          .string()
          .optional()
          .describe("GitHub owner/repo that backs the Storybook."),
        readableVia: z
          .enum(["unknown", "web", "github_cli"])
          .optional()
          .describe("Route an agent should use to read Storybook."),
        sourceHint: z
          .string()
          .optional()
          .describe("Source or artifact hint for the Storybook."),
      },
    },
    async ({
      workspaceId,
      resourceId,
      url,
      accessKind,
      externalRepo,
      readableVia,
      sourceHint,
    }) =>
      toStructuredResult({
        result: await updateWorkspaceStorybookResourceAccess({
          workspaceId,
          resourceId,
          url,
          accessKind,
          externalRepo,
          readableVia,
          sourceHint,
        }),
      }),
  );

  // `stave_respond_approval` is not served: every MCP client shares one local
  // token, so the server cannot tell the user from an agent, and an agent never
  // grants consent. Approvals are answered in Stave's own UI.
  server.registerTool(
    "stave_respond_user_input",
    {
      description:
        "Respond to a pending user-input request emitted by a running task. A question with toolName `request_user_input_async` did not pause the task; answer it with a follow-up message to the task instead.",
      inputSchema: {
        workspaceId: z.string().min(1).describe("Workspace id."),
        taskId: z.string().min(1).describe("Task id."),
        requestId: z.string().min(1).describe("User-input request id."),
        answers: z
          .record(z.string(), z.string())
          .optional()
          .describe("Answer map keyed by question id."),
        denied: z
          .boolean()
          .optional()
          .describe("Mark the request as denied instead of answered."),
      },
    },
    async ({ workspaceId, taskId, requestId, answers, denied }) =>
      toStructuredResult({
        result: await respondUserInput({
          workspaceId,
          taskId,
          requestId,
          answers,
          denied,
        }),
      }),
  );

  // The card in the calling task is the consent, so this never takes an
  // approval; the value reaches the vault over its own IPC, never this call.
  server.registerTool(
    "stave_request_secret",
    SECRET_REQUEST_TOOL_CONFIG,
    async (input, extra) =>
      toStructuredResult(
        await runSecretRequestTool({
          caller: await resolveStaveMcpCaller(turnGrants),
          input,
          broker: getSecretRequestBroker(),
          signal: extra.signal,
        }),
      ),
  );

  // ---- Browser tools (navigate, screenshot, DOM, evaluate, etc.) ----
  // Every tool schema is part of the prompt of each fresh provider session that
  // attaches this server, and these are ~27 of them. Skipping registration when
  // the user has no use for Lens removes that recurring cost outright.
  if (options?.browserToolsEnabled !== false) {
    registerBrowserTools(server);
  }

  return server;
}

export async function startStaveMcpServer() {
  if (httpServer) {
    return;
  }

  const config = await readStaveLocalMcpConfig();
  if (!config.enabled) {
    currentManifest = null;
    stopPrimaryManifestReclaimLoop();
    await removeManifestFiles();
    await releaseCliMcpRegistrations({ config, phase: "remove" });
    console.log("[stave-mcp] local MCP server disabled in settings");
    return;
  }

  const host = "127.0.0.1";
  const requestedPort = config.port;
  const token = config.token || randomUUID();
  // Read once at listen time: the tool list a session sees must stay stable
  // for that session, and changing it restarts the server anyway.
  const browserToolsEnabled = config.browserToolsEnabled;

  const nextServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}`);
    const startedAt = Date.now();
    const createdAt = new Date().toISOString();

    if (url.pathname === "/health") {
      writeJson(res, 200, {
        ok: true,
        service: "stave-local-mcp",
        pid: process.pid,
        version: app.getVersion(),
      });
      return;
    }

    if (url.pathname !== "/mcp") {
      writeJson(res, 404, { ok: false, message: "Not found." });
      return;
    }

    if (resolveAuthToken(req, url) !== token) {
      writeJson(res, 401, { ok: false, message: "Unauthorized." });
      await persistLocalMcpRequestLog({
        httpMethod: req.method ?? "GET",
        path: url.pathname,
        statusCode: 401,
        errorMessage: "Unauthorized.",
        createdAt,
        durationMs: Date.now() - startedAt,
      });
      return;
    }

    try {
      const body = req.method === "POST" ? await readJsonBody(req) : undefined;
      const server = createToolServer({
        browserToolsEnabled: browserToolsEnabled,
        turnGrants: readTurnGrantHeaders(req.headers),
      });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });

      await server.connect(transport);
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      const unattendedAutomationAuthorizationToken = url.searchParams
        .get(STAVE_UNATTENDED_AUTOMATION_QUERY_PARAM)
        ?.trim();
      await runWithUnattendedAutomationAuthorization(
        unattendedAutomationAuthorizationToken,
        () => transport.handleRequest(req, res, body),
      );
      await persistLocalMcpRequestLog({
        httpMethod: req.method ?? "GET",
        path: url.pathname,
        body,
        statusCode: res.statusCode || 200,
        createdAt,
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      console.error("[stave-mcp] request failed", error);
      if (!res.headersSent) {
        writeJson(res, 500, {
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: `Internal server error: ${String(error)}`,
          },
          id: null,
        });
      }
      await persistLocalMcpRequestLog({
        httpMethod: req.method ?? "GET",
        path: url.pathname,
        statusCode: res.statusCode || 500,
        errorMessage: error instanceof Error ? error.message : String(error),
        createdAt,
        durationMs: Date.now() - startedAt,
      });
    }
  });

  const normalizedRequestedPort = Number.isFinite(requestedPort)
    ? requestedPort
    : 0;
  try {
    await listenOnPort(nextServer, host, normalizedRequestedPort);
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException)?.code === "EADDRINUSE" &&
      normalizedRequestedPort !== 0
    ) {
      // Never fail startup over a busy fixed port: fall back to an ephemeral
      // one and let the manifest carry the real endpoint.
      console.warn(
        `[stave-mcp] port ${normalizedRequestedPort} is in use; falling back to an OS-assigned port`,
      );
      try {
        await listenOnPort(nextServer, host, 0);
      } catch (fallbackError) {
        nextServer.close();
        throw fallbackError;
      }
    } else {
      nextServer.close();
      throw error;
    }
  }

  httpServer = nextServer;

  const address = nextServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to resolve local MCP server address.");
  }

  const stdioProxyScript = resolveStaveMcpStdioProxyScriptPath({
    moduleUrl: import.meta.url,
  });

  const manifest: StaveLocalMcpManifest = {
    version: 1,
    name: "stave-local-mcp",
    mode: "local-only",
    url: `http://${host}:${address.port}/mcp`,
    healthUrl: `http://${host}:${address.port}/health`,
    token,
    host,
    port: address.port,
    pid: process.pid,
    appVersion: app.getVersion(),
    startedAt: new Date().toISOString(),
    stdioProxyScript,
  };

  await writeManifest(manifest);
  currentManifest = manifest;
  await syncCliMcpRegistrations({ config, manifest });
  startPrimaryManifestReclaimLoop();
  console.log("[stave-mcp] listening", {
    url: manifest.url,
    manifestPaths,
  });
}

export async function stopStaveMcpServer() {
  const config = await readStaveLocalMcpConfig().catch(() => null);
  const currentServer = httpServer;
  httpServer = null;
  currentManifest = null;
  stopPrimaryManifestReclaimLoop();
  await removeManifestFiles();
  if (config) {
    await releaseCliMcpRegistrations({ config, phase: "clear" });
  }
  if (!currentServer) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    currentServer.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
    // `close` only stops accepting new sockets; lingering keep-alive
    // connections would otherwise hold the restart open for the keep-alive
    // timeout and stall the caller that is waiting to rebind.
    currentServer.closeIdleConnections?.();
    currentServer.closeAllConnections?.();
  });
}

export async function restartStaveMcpServer() {
  await stopStaveMcpServer();
  await startStaveMcpServer();
}

export async function getStaveMcpServerStatus(): Promise<StaveLocalMcpStatus> {
  const config = await readStaveLocalMcpConfig();
  const claudeCodeRegistration = await getClaudeCodeMcpRegistrationStatus({
    autoRegister: config.claudeCodeAutoRegister,
    manifest: currentManifest,
  });
  const codexRegistration = await getCodexMcpRegistrationStatus({
    autoRegister: config.codexAutoRegister,
    manifest: currentManifest,
  });
  return {
    config,
    running: Boolean(httpServer && currentManifest),
    manifest: currentManifest,
    manifestPaths: [...manifestPaths],
    configPath: getStaveLocalMcpConfigPath(),
    claudeCodeRegistration,
    codexRegistration,
  };
}

export async function updateStaveMcpServerConfig(
  patch: Partial<StaveLocalMcpConfig>,
) {
  await updateStaveLocalMcpConfig(patch);
  await restartStaveMcpServer();
  return getStaveMcpServerStatus();
}

export async function rotateStaveMcpToken() {
  await updateStaveLocalMcpConfig({ token: randomUUID() });
  await restartStaveMcpServer();
  return getStaveMcpServerStatus();
}
