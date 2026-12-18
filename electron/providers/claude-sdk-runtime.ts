import { loadSharedMcpRegistry, recordSharedMcpSession } from "./shared-mcp-runtime";
import { createClaudeBackgroundTaskObserver } from "./claude-background-tasks";
import { resolveBrowseClaudeServer } from "./browse-browser";
import { runQuestionRequestId, RUN_QUESTION_WAIT_STOP_REASON } from "../../src/lib/agent-runs/persistent-question";
import { currentProviderAccountId, providerAccountKey, providerAccountKeyMatchesTask } from "../provider-accounts/runtime-scope";
import { currentClaudeGateway, validateClaudeGatewayModel } from "../provider-accounts/gateway-runtime";
import { normalizeMcpName } from "../provider-accounts/mcp-delegation";
import { createClaudeModelResolutionTracker } from "./claude-model-resolution";
import { CLAUDE_TOOLLESS_QUERY_OPTIONS, isToolsDisabledTurn } from "./toolless-turn";
import {
  buildClaudeDenyPermissionResult,
  resolveClaudeDisallowedTools,
  resolveClaudePermissionMode,
  resolveTrustedApprovalInput,
  shouldDenyClaudeToolInSecondaryReadOnly,
  validateClaudePermissionResult,
  type ClaudePermissionMode,
  type ClaudePermissionResult,
} from "./claude-permission-policy";
export {
  isReadOnlyMcpLeafToolName,
  resolveClaudeDisallowedTools,
  resolveClaudePermissionModeDecision,
  shouldAutoAllowClaudeTool,
  shouldDenyClaudeToolInSecondaryReadOnly,
} from "./claude-permission-policy";
import { createClaudeAutoModeNotice, shouldKeepClaudeReadOnlyPrompt } from "./claude-auto-mode";
import { isUsageLimitErrorText } from "../../src/lib/providers/usage-limit-stop";
import { classifyProviderTurnStopReason } from "../../src/lib/providers/turn-stop-reason";
import { resolveClaudeTurnGuardrail, withClaudeTurnGuardrails } from "./claude-guardrail-hook";
import { resolveClaudeApprovalExtras } from "./approval-allow-always";
import {
  buildClaudeApprovalDecisionEvent, CLAUDE_HANDOFF_ALLOW_DECIDERS, CLAUDE_HANDOFF_ALLOW_MESSAGES, resolveClaudeHandoffDecision,
  type ClaudeApprovalDecider,
} from "./claude-permission-handoff";
export {
  describeClaudeAutoModeFallback,
  resolveClaudeAutoModeAvailability,
  shouldKeepClaudeReadOnlyPrompt,
} from "./claude-auto-mode";
import { spawn as spawnResourceProcess, type ChildProcess } from "node:child_process";
import { retainResourceProcessOwner, forgetResourceProcess } from "../shared/resource-process-owners";
import { createClaudeContextUsageTracker } from "./claude-context-usage";
import { toClaudeContextUsageSnapshot } from "./claude-context-usage-snapshot";
import { recordClaudeRateLimitObservation } from "./rate-limits/claude-rate-limits-observation";
import {
  mapClaudeMessageToEvents as mapClaudeEvents,
  type ClaudeIncomingMessage,
} from "./claude-event-mapping";
import { consumeClaudeReadOnlyPromptStream, type ClaudeReadOnlyPromptProgress, type ClaudeReadOnlyPromptResult } from "./claude-read-only-prompt-stream";
import { createClaudeCompactionTracker } from "./claude-compaction";
import { claudeNativePlanEnv } from "./native-plan-options";
import { CLAUDE_MCP_DISCOVERY_GRACE_MS, readSettledClaudeMcpStatus, observeClaudeMcpReadiness, summarizeClaudeMcpReadiness } from "./claude-mcp-readiness-summary";
import { buildClaudeSystemPrompt } from "./claude-system-prompt";
import { createClaudeSubagentPreToolUseHook, createClaudeSubagentStartHook } from "./claude-subagent-hooks";
export { resolveClaudeForegroundSubagentInput } from "./claude-subagent-hooks";
export { buildClaudeSystemPrompt, STAVE_TURN_BEHAVIOR_DIRECTIVE } from "./claude-system-prompt";
import { requireCompactResumeSession } from "../../src/lib/providers/native-compaction";
import { claudeFastModeEnabled, claudeModelForcesAdaptiveThinking } from "../../src/lib/providers/claude-model-requirements";
import { DEFAULT_CLAUDE_HAIKU_MODEL, resolveDefaultClaudeFallbackModel } from "../../src/lib/providers/model-catalog";
import type {
  BridgeEvent,
  ProviderResponderResult,
  ProviderSteerResponder,
  StreamTurnArgs,
} from "./types";
import {
  isProviderNativeSlashCommandInput,
  filterPromptRetrievedContext,
  resolveProviderResumeSessionId,
} from "../../src/lib/providers/provider-request-translators";
import { buildClaudeTurnPrompt } from "./claude-turn-context";
import { measureTurnRequest, withTurnRequestMeasurement } from "./turn-request-measurement";
import {
  MAX_PROVIDER_APPROVAL_DESCRIPTION_CHARS,
  sanitizeTextField,
} from "../../src/lib/file-context-sanitization";
import { parsePullRequestSuggestionResponse } from "../../src/lib/source-control-pr";
import { STAVE_MCP_SCOPED_RETRIEVED_CONTEXT_SOURCE_IDS } from "../../src/lib/task-context/current-task-awareness";
import { dedupeRetrievedContextForSession } from "./retrieved-context-dedup";
import {
  buildIntentGuardPrompt,
  buildReviewDiffPrompt,
  parseReviewFindings,
  type PrePrReviewFinding,
} from "../../src/lib/source-control-review";
import { modelAcceptsExplicitEffort } from "../../src/lib/providers/model-effort";
import {
  coerceClaudeElicitationAnswer,
  mapClaudeElicitationToUserInput,
  mapClaudeUserDialogToUserInput,
  parseClaudeQuestionList,
  shouldAutoAcceptClaudeElicitation,
} from "./claude-user-input";
import {
  buildClaudeQuestionAnswerInput,
  createClaudeQuestionCapabilityTracker,
} from "./claude-question-response";
export {
  parseClaudeQuestionList,
  shouldAutoAcceptClaudeElicitation,
} from "./claude-user-input";
import type {
  ClaudeContextUsageResponse,
  ClaudeFileRewindResponse,
  ClaudeMcpOauthLoginResponse,
  ClaudeMcpServerStatusSnapshot,
  ClaudeInstalledPluginsResponse,
  ClaudeMcpStatusResponse,
  ClaudePluginReloadResponse,
} from "../../src/lib/providers/provider.types";
import type {
  AgentDefinition,
  CanUseTool,
  HookCallback,
  McpServerConfig,
  McpServerStatus,
  OnElicitation,
  OnUserDialog,
  Options,
  Query,
  SDKMessage,
  SDKAssistantMessage,
  SDKControlReloadPluginsResponse,
  SDKSystemMessage,
  SDKResultMessage,
  SDKUserMessage,
  SettingSource,
  SlashCommand,
} from "@anthropic-ai/claude-agent-sdk";
import { toText } from "./utils";
import {
  buildClaudeNativeImageBlocks,
  buildClaudeNativeUserContent,
  collectNativeImageInputs,
  type ClaudeNativeImageBlock,
} from "./native-image-input";
import { createTurnDiffTracker } from "./turn-diff-tracker";
import os from "node:os";
import path from "node:path";
import {
  canExecutePath,
  normalizeExecutablePathValue,
} from "./executable-path";
import {
  buildClaudeCliEnv,
  refreshMcpLoginShellEnv,
  resolveClaudeCliExecutablePath,
} from "./cli-path-env";
import {
  readStaveLocalMcpManifest,
  STAVE_LOCAL_MCP_SERVER_NAME,
  toClaudeSdkMcpServerConfig,
} from "../main/stave-local-mcp-manifest";
import { resolveBoundSecretEnv } from "../main/browser/secret-service";
import { storeWorkspaceToolResultImages } from "./claude-tool-result-image-store";
import { createClaudeMcpAppViewCapture } from "./claude-mcp-app-views";
import {
  buildClaudeBackgroundHoldNotice,
  createClaudePostResultBackgroundHold,
  readClaudeStreamUntilBackgroundHold,
} from "./claude-background-hold";
import { stripReservedSecretEnvNames } from "../../src/lib/secrets/secrets";
import {
  parseBooleanEnv,
  parsePositiveIntEnv,
  probeExecutableVersion,
  summarizePathHead,
} from "./runtime-shared";
import {
  createBoundedBridgeEventCollector,
  measureBridgeEventBytes,
} from "./provider-buffering";
import {
  getClaudeMcpConfigPaths,
  McpConfigRefreshTracker,
} from "./mcp-config-refresh";
import {
  buildClaudeMcpSessionConfig,
  withClaudeMcpConfigFile,
  type ClaudeMcpConfigDiagnostic,
} from "./claude-mcp-config";
import { resolveSharedClaudeMcpStateFile } from "../provider-accounts/shared-mcp";
import {
  resolveClaudeInstalledPlugins,
  resolveClaudePluginEnablement,
  resolveClaudePluginLoadDecision,
  type ClaudePluginLoadDecision,
} from "./claude-plugin-config";
import { sanitizeMcpDiagnosticText } from "./mcp-config-management-shared";
import { DEFAULT_READ_ONLY_PROMPT_LABEL } from "./read-only-prompt-labels";
import { createToolTimingRecorder } from "./tool-timing";
import {
  isClaudeChromeToolName,
  isPlainWebFetchToolName,
  isProviderBrowserAuthWallOutput,
  parseProviderBrowserDomains,
  shouldActivateProviderBrowser,
} from "../../src/lib/provider-browser";

const CLAUDE_EVENT_RETAINED_BYTES_MAX = 2 * 1024 * 1024;
const CLAUDE_OVERFLOW_TAIL_EVENTS: BridgeEvent[] = [
  {
    type: "error",
    message:
      "Claude turn output was truncated in non-stream replay because the retained snapshot limit was exceeded.",
    recoverable: true,
  },
  { type: "done", stop_reason: "output_overflow" },
];
const CLAUDE_OVERFLOW_TAIL_BYTES = CLAUDE_OVERFLOW_TAIL_EVENTS.reduce(
  (total, event) => total + measureBridgeEventBytes(event),
  0,
);
// ---------------------------------------------------------------------------
// Prewarm: eagerly cache the SDK module import and executable path resolution
// so the first query() call doesn't pay those costs.
// ---------------------------------------------------------------------------

let prewarmSdkModulePromise: Promise<
  typeof import("@anthropic-ai/claude-agent-sdk")
> | null = null;
let prewarmExecutablePath: string | null = null;

async function getPrewarmedSdkModule(): Promise<
  typeof import("@anthropic-ai/claude-agent-sdk")
> {
  if (!prewarmSdkModulePromise) {
    // Every Claude session starts through this `query()`, so none of them
    // carries MCP credentials on its command line or in its environment.
    prewarmSdkModulePromise = import("@anthropic-ai/claude-agent-sdk").then((mod) => ({
      ...mod,
      query: withClaudeMcpConfigFile(mod.query) as typeof mod.query,
    }));
  }
  return prewarmSdkModulePromise;
}

function getPrewarmedExecutablePath(): string {
  if (prewarmExecutablePath == null) {
    prewarmExecutablePath = resolveClaudeExecutablePath();
  }
  return prewarmExecutablePath;
}

function resolveClaudeRuntimeExecutablePath(args: {
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}) {
  const explicitPath = normalizeExecutablePathValue({
    value: args.runtimeOptions?.claudeBinaryPath,
  });
  if (explicitPath) {
    return explicitPath;
  }
  return getPrewarmedExecutablePath();
}

/**
 * Trigger eager SDK module import.
 * Call this early (e.g. at app startup) so the first query() is fast.
 * Safe to call multiple times — subsequent calls are no-ops.
 */
export function prewarmClaudeSdk(): void {
  getPrewarmedSdkModule().catch(() => {
    // Reset so next attempt retries
    prewarmSdkModulePromise = null;
  });
  // CLI discovery invokes login shells and candidate version probes. Resolve
  // it when needed instead of blocking the host's ready handshake and every
  // unrelated request during startup.
}

export function resolveClaudeExecutablePath(
  args: { explicitPath?: string } = {},
) {
  return resolveClaudeCliExecutablePath({
    explicitPath: args.explicitPath,
  });
}

export function buildClaudeEnv(args: {
  executablePath: string;
  cwd?: string;
  accountProfileId?: string;
  mcpConfigPaths?: readonly string[];
  enabledPlugins?: ClaudePluginLoadDecision;
}) {
  return buildClaudeCliEnv(args);
}

function buildClaudeDiagnostics(args: {
  executablePath: string;
  taskId?: string;
  cwd: string;
}) {
  // A version probe loads no MCP server, so it needs none of their variables.
  const env = buildClaudeEnv({ executablePath: args.executablePath, mcpConfigPaths: [] });
  const versionProbe = args.executablePath
    ? probeExecutableVersion({
        executablePath: args.executablePath,
        env,
      })
    : null;

  return {
    taskId: args.taskId ?? "default",
    cwd: args.cwd,
    executablePath: args.executablePath || "<sdk-default>",
    executableExists: args.executablePath
      ? canExecutePath({ path: args.executablePath })
      : null,
    envPathHead: summarizePathHead({ value: env.PATH }),
    claudeConfigDir: env.CLAUDE_CONFIG_DIR?.trim() || null,
    electronEnv: {
      ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE ?? "",
      ELECTRON_NO_ATTACH_CONSOLE: process.env.ELECTRON_NO_ATTACH_CONSOLE ?? "",
      ELECTRON_NO_ASAR: process.env.ELECTRON_NO_ASAR ?? "",
    },
    versionProbe: versionProbe
      ? {
          status: versionProbe.status,
          signal: versionProbe.signal,
          error: versionProbe.error,
          stdout: versionProbe.stdout,
          stderr: versionProbe.stderr,
        }
      : null,
  };
}

function normalizeClaudeToolInput(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return {};
  }
  return input as Record<string, unknown>;
}

function normalizeClaudeSkillSlug(value: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const firstToken = trimmed.split(/\s+/)[0] ?? "";
  const withoutPrefix = firstToken.replace(/^[/$]+/, "");
  const slug = withoutPrefix.match(/^[A-Za-z0-9._-]+/)?.[0]?.toLowerCase();
  return slug || null;
}

function extractClaudeSkillSlugFromRecord(input: Record<string, unknown>) {
  const candidateKeys = [
    "skill",
    "slug",
    "name",
    "command",
    "skill_name",
    "skillName",
  ] as const;
  for (const key of candidateKeys) {
    const value = input[key];
    if (typeof value !== "string") {
      continue;
    }
    const slug = normalizeClaudeSkillSlug(value);
    if (slug) {
      return slug;
    }
  }
  return null;
}

export function extractClaudeRequestedSkillSlug(args: {
  input: Record<string, unknown>;
}) {
  const direct = extractClaudeSkillSlugFromRecord(args.input);
  if (direct) {
    return direct;
  }
  const nestedInput = args.input.input;
  if (
    nestedInput &&
    typeof nestedInput === "object" &&
    !Array.isArray(nestedInput)
  ) {
    return extractClaudeSkillSlugFromRecord(
      nestedInput as Record<string, unknown>,
    );
  }
  return null;
}

export function shouldRedirectClaudePreloadedSkillToolUse(args: {
  toolName: string;
  input: Record<string, unknown>;
  preloadedSkillSlugs: ReadonlySet<string>;
}) {
  if (args.toolName.trim().toLowerCase() !== "skill") {
    return null;
  }
  if (args.preloadedSkillSlugs.size === 0) {
    return null;
  }
  const slug = extractClaudeRequestedSkillSlug({ input: args.input });
  if (!slug || !args.preloadedSkillSlugs.has(slug)) {
    return null;
  }
  return slug;
}

function collectClaudeActivatedSkillSlugs(args: {
  conversation?: StreamTurnArgs["conversation"];
}) {
  const activatedSkillSlugs = new Set<string>();
  args.conversation?.contextParts.forEach((part) => {
    if (part.type !== "skill_context") {
      return;
    }
    part.skills.forEach((skill) => {
      [skill.slug, skill.invocationToken, skill.name].forEach((value) => {
        const normalized = normalizeClaudeSkillSlug(value);
        if (normalized) {
          activatedSkillSlugs.add(normalized);
        }
      });
    });
  });
  return activatedSkillSlugs;
}

/**
 * Registers the task agent's in-turn subagents (its `canCall` agents) as
 * Claude `agents`, so the lead calls them with the Agent tool.
 *
 * - `background` is never set: Stave's turn loop cannot deliver a background
 *   completion notification, so every subagent stays foreground.
 * - `permissionMode` mirrors the lead turn, so a read-only or asking turn
 *   cannot gain write access by calling a subagent.
 * - `effort` is passed only for tiers Claude accepts.
 */
const CLAUDE_SUBAGENT_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
export function buildClaudeNativeSubagentAgents(args: {
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  permissionMode: ClaudePermissionMode;
}): Record<string, AgentDefinition> | undefined {
  const definitions = args.runtimeOptions?.nativeSubagents ?? [];
  if (definitions.length === 0) return undefined;
  return Object.fromEntries(definitions.map((definition) => [definition.name, {
    description: definition.description,
    prompt: definition.instructions,
    ...(definition.model ? { model: definition.model } : {}),
    ...(definition.effort && CLAUDE_SUBAGENT_EFFORTS.has(definition.effort)
      ? { effort: definition.effort as NonNullable<AgentDefinition["effort"]> }
      : {}),
    ...(definition.tools?.length ? { tools: [...definition.tools] } : {}),
    ...(definition.maxTurns ? { maxTurns: definition.maxTurns } : {}),
    permissionMode: args.permissionMode,
  } satisfies AgentDefinition]));
}

async function resolveEmbeddedStaveLocalMcpServers(options?: {
  turnGrants?: StreamTurnArgs["staveTurnGrants"];
  unattendedAutomationAuthorizationToken?: string;
}): Promise<Record<string, McpServerConfig> | undefined> {
  const manifest = await readStaveLocalMcpManifest();
  if (!manifest) {
    return undefined;
  }
  return {
    [STAVE_LOCAL_MCP_SERVER_NAME]: toClaudeSdkMcpServerConfig(manifest, {
      turnGrants: options?.turnGrants ?? {},
      unattendedAutomationAuthorizationToken:
        options?.unattendedAutomationAuthorizationToken,
    }),
  };
}

function logClaudeMcpConfigDiagnostic(diagnostic: ClaudeMcpConfigDiagnostic) {
  console.warn("[claude-sdk-runtime] skipped Claude MCP configuration", {
    kind: diagnostic.kind,
    source: diagnostic.source,
    ...(diagnostic.serverName ? { serverName: diagnostic.serverName } : {}),
  });
}

async function resolveClaudeMcpServersForQuery(args: {
  turnGrants?: StreamTurnArgs["staveTurnGrants"];
  cwd: string;
  claudeExecutablePath: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  claudeConfigDir?: string;
  unattendedAutomationAuthorizationToken?: string;
  includeSharedRegistry?: boolean;
  browseServer?: McpServerConfig;
}) {
  const staveServers = await resolveEmbeddedStaveLocalMcpServers({
    turnGrants: args.turnGrants,
    unattendedAutomationAuthorizationToken:
      args.unattendedAutomationAuthorizationToken,
  });
  const claudeConfigDir =
    args.claudeConfigDir ??
    buildClaudeEnv({
      executablePath: args.claudeExecutablePath,
      cwd: args.cwd,
    }).CLAUDE_CONFIG_DIR;
  const sessionConfig = await buildClaudeMcpSessionConfig({
    cwd: args.cwd,
    claudeConfigDir,
    sharedStateFilePath: resolveSharedClaudeMcpStateFile({ claudeConfigDir }),
    staveServers,
    browseServer: args.browseServer,
    sharedEntries: args.includeSharedRegistry ? await loadSharedMcpRegistry() : undefined,
    strict: args.runtimeOptions?.claudeStrictMcpConfig === true,
    onDiagnostic: logClaudeMcpConfigDiagnostic,
    onStaveOverride: ({ serverName, replacedSource }) => {
      console.warn(
        "[claude-sdk-runtime] Stave MCP server overrides configured server",
        {
          serverName,
          replacedSource,
        },
      );
    },
  });
  return {
    ...sessionConfig,
    hasStaveLocalMcp: Boolean(staveServers),
  };
}

/**
 * Resolves the `enabledPlugins` map for a query from the CLI's own plugin
 * inventory plus Stave's plugin policy.
 *
 * Stave narrows `settingSources` (default `["project"]`), so the `user` layer
 * that `claude plugin install` writes to is never read and CLI-installed
 * plugins would silently never load. Re-stating the decision through the SDK's
 * inline `settings` — the flag layer, which outranks user/project/local — makes
 * marketplace installs work without dragging in unrelated user-level settings.
 *
 * Secondary read-only turns stay plugin-free: they already pass `plugins: []`,
 * and a read-only observation turn must not gain extra commands, agents, or
 * hooks.
 */
async function resolveClaudeEnabledPluginsForQuery(args: {
  cwd: string;
  claudeExecutablePath: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  claudeConfigDir?: string;
  secondaryReadOnly?: boolean;
}): Promise<Record<string, boolean> | undefined> {
  if (args.secondaryReadOnly) {
    return undefined;
  }
  const mode = args.runtimeOptions?.claudePluginMode ?? "claude-config";
  const rawOverrides = args.runtimeOptions?.claudePluginOverrides;
  const overrides =
    rawOverrides && Object.keys(rawOverrides).length > 0
      ? rawOverrides
      : undefined;
  // Nothing to state: no CLI-installed plugin may load and no per-plugin
  // override needs re-stating, so skip the inventory read entirely.
  if (mode === "off" && !overrides) {
    return undefined;
  }
  try {
    const claudeConfigDir =
      args.claudeConfigDir ??
      buildClaudeEnv({
        executablePath: args.claudeExecutablePath,
        accountProfileId: args.runtimeOptions?.claudeAccountProfileId,
        cwd: args.cwd,
      }).CLAUDE_CONFIG_DIR;
    const inventory = await resolveClaudeInstalledPlugins({
      cwd: args.cwd,
      claudeConfigDir,
    });
    const enablement = resolveClaudePluginEnablement({
      plugins: inventory.plugins,
      mode,
      ...(overrides ? { overrides } : {}),
    });
    return Object.keys(enablement).length > 0 ? enablement : undefined;
  } catch (error) {
    console.warn("[claude-sdk-runtime] Claude plugin resolution failed", {
      cwd: args.cwd,
      error: toText(error),
    });
    return undefined;
  }
}

/**
 * AskUserQuestion is a blocking user interaction, not an action approval.
 * Force it through the host permission callback even when Claude's ordinary
 * action approvals are bypassed.
 */
export const claudeAskUserQuestionPreToolUseHook: HookCallback = async (
  input,
) => {
  if (
    input.hook_event_name !== "PreToolUse" ||
    input.tool_name.trim().toLowerCase() !== "askuserquestion"
  ) {
    return {};
  }
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "ask",
      permissionDecisionReason:
        "Stave must collect the requested user input before Claude continues.",
    },
  };
};

/**
 * Tells the model to stop re-fetching a URL that came back as an auth wall.
 *
 * Detection alone would leave the model to keep hammering WebFetch with small
 * variations for the rest of the turn, because from its side a 403 body looks
 * like something a different request might fix. It cannot: the missing piece is
 * a signed-in session that this turn has no browser for. Stave answers that by
 * queueing one `@web` follow-up turn once this one ends, so the only useful
 * thing left in *this* turn is to stop fetching and report.
 *
 * Registered when the provider browser is off for the turn but automatic
 * fallback can still act. When the browser is already attached (`@web` or the
 * Always browser mode), `claudeWebFetchAuthWallBrowserAttachedPostToolUseHook`
 * points the model at the Chrome tools instead.
 */
function createClaudeWebFetchAuthWallPostToolUseHook(
  additionalContext: string,
): HookCallback {
  return async (input) => {
    if (
      input.hook_event_name !== "PostToolUse" ||
      !isPlainWebFetchToolName(input.tool_name)
    ) {
      return {};
    }
    const response = input.tool_response;
    const output =
      typeof response === "string" ? response : JSON.stringify(response ?? "");
    if (!isProviderBrowserAuthWallOutput(output)) {
      return {};
    }
    return {
      hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext },
    };
  };
}

export const claudeWebFetchAuthWallPostToolUseHook =
  createClaudeWebFetchAuthWallPostToolUseHook(
    "Stave: that fetch was refused by a login wall or bot check, not by a " +
      "bad URL. A plain fetch has no signed-in session, so retrying it — or " +
      "trying a mirror, an API path, or curl — will fail the same way. Stop " +
      "fetching this host, finish what you can without it, and report what " +
      "is missing. Stave will retry with the browser attached afterwards.",
  );

/**
 * Same detection for a turn that already has the user's Chrome attached. The
 * model would otherwise keep varying WebFetch calls, so it is told the
 * signed-in session it needs is one tool away.
 */
export const claudeWebFetchAuthWallBrowserAttachedPostToolUseHook =
  createClaudeWebFetchAuthWallPostToolUseHook(
    "Stave: that fetch was refused by a login wall or bot check, not by a " +
      "bad URL. Do not retry it with WebFetch, a mirror, an API path, or curl. " +
      "The user's Chrome is attached to this turn: read the page through the " +
      "`mcp__claude-in-chrome__*` tools using the signed-in session (look them " +
      "up first if they are deferred). Do not replay writes or inspect " +
      "credentials; if Chrome cannot reach it either, report that.",
  );

function summarizeClaudePermissionRequest(args: {
  toolName: string;
  input: Record<string, unknown>;
  title?: string;
  displayName?: string;
  description?: string;
  decisionReason?: string;
  blockedPath?: string;
}) {
  const details: string[] = [];
  if (args.title?.trim()) {
    details.push(args.title.trim());
  }
  if (args.displayName?.trim()) {
    details.push(args.displayName.trim());
  }
  if (args.description?.trim()) {
    details.push(args.description.trim());
  }
  if (args.decisionReason?.trim()) {
    details.push(args.decisionReason.trim());
  }
  if (args.blockedPath?.trim()) {
    details.push(`Blocked path: ${args.blockedPath.trim()}`);
  }
  const renderedInput = toText(args.input ?? {}).trim();
  if (renderedInput) {
    details.push(`Input: ${renderedInput}`);
  }
  return details.length > 0
    ? sanitizeTextField({
        value: details.join("\n"),
        label: "approval description",
        maxChars: MAX_PROVIDER_APPROVAL_DESCRIPTION_CHARS,
      })
    : `Claude requested permission to run ${args.toolName}.`;
}

export class ClaudeToolDecisionTimeoutError extends Error {
  readonly timeoutMs: number;
  constructor(timeoutMs: number) {
    super(`Claude tool permission request timed out after ${timeoutMs}ms.`);
    this.name = "ClaudeToolDecisionTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export const CLAUDE_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS = 45 * 60 * 1000;

export function resolveClaudeApprovalDecisionTimeoutMs(args: {
  envValue?: string;
  override?: number;
}) {
  if (typeof args.override === "number" && Number.isFinite(args.override)) {
    return Math.max(0, Math.floor(args.override));
  }
  return parsePositiveIntEnv({
    value: args.envValue,
    fallback: CLAUDE_APPROVAL_DECISION_TIMEOUT_DEFAULT_MS,
  });
}

export function waitForClaudeToolDecision<T>(args: {
  signal: AbortSignal;
  register: (resolve: (value: T) => void) => () => void;
  /**
   * Emits the request event, called only after the resolver is registered.
   *
   * Emission is synchronous all the way to whoever is listening, so announcing
   * before registering left a window where an answer produced inside that call
   * found no resolver and was reported as an unknown request. Announcing here
   * also means an already-aborted request is never announced at all, instead
   * of posting a card that can no longer be answered.
   */
  announce?: () => void;
  /**
   * Maximum time in milliseconds to wait for the responder to resolve the
   * decision. When exceeded, the promise rejects with a
   * {@link ClaudeToolDecisionTimeoutError}. Pass `0` (or omit) to disable.
   * This is the last line of defence against responder routing bugs — it
   * prevents the SDK promise from hanging forever when
   * `registerApprovalResponder`/`registerUserInputResponder` fail to invoke
   * the registered resolver (e.g. turn id mismatch, session cleaned up
   * early).
   */
  timeoutMs?: number;
}) {
  return new Promise<T>((resolve, reject) => {
    if (args.signal.aborted) {
      reject(new Error("Claude tool permission request aborted."));
      return;
    }
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    const clearTimeoutHandle = () => {
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
    };
    const cleanup = args.register((value) => {
      clearTimeoutHandle();
      args.signal.removeEventListener("abort", handleAbort);
      resolve(value);
    });
    const handleAbort = () => {
      clearTimeoutHandle();
      cleanup();
      reject(new Error("Claude tool permission request aborted."));
    };
    args.signal.addEventListener("abort", handleAbort, { once: true });
    const timeoutMs = args.timeoutMs ?? 0;
    if (timeoutMs > 0) {
      timeoutHandle = setTimeout(() => {
        timeoutHandle = null;
        args.signal.removeEventListener("abort", handleAbort);
        cleanup();
        reject(new ClaudeToolDecisionTimeoutError(timeoutMs));
      }, timeoutMs);
    }
    try {
      args.announce?.();
    } catch (error) {
      // Nothing can answer a request nobody was told about, so unwind the
      // registration instead of leaving it to time out the turn.
      clearTimeoutHandle();
      args.signal.removeEventListener("abort", handleAbort);
      cleanup();
      reject(error);
    }
  });
}

export function buildClaudeApprovalPermissionResult(args: {
  approved: boolean;
  normalizedInput: Record<string, unknown>;
  denialMessage: string;
}): ClaudePermissionResult {
  if (!args.approved) {
    return buildClaudeDenyPermissionResult({
      message: args.denialMessage,
      context: "approval:deny",
    });
  }

  // The installed SDK runtime validates successful permission results more
  // strictly than its published TypeScript surface. Returning the current
  // input avoids a malformed allow response when no input changes are needed.
  return validateClaudePermissionResult({
    candidate: {
      behavior: "allow",
      updatedInput: args.normalizedInput,
    },
    fallbackMessage: args.denialMessage,
    context: "approval:allow",
  });
}

export function buildClaudeUserInputPermissionResult(args: {
  normalizedInput: Record<string, unknown>;
  answers?: Record<string, string>;
  denied?: boolean;
  supportsUnanswered?: boolean;
}): ClaudePermissionResult {
  if (args.denied) {
    return buildClaudeDenyPermissionResult({
      message: "User declined to answer questions.",
      context: "user-input:deny",
    });
  }

  return validateClaudePermissionResult({
    candidate: {
      behavior: "allow",
      updatedInput: buildClaudeQuestionAnswerInput(args),
    },
    fallbackMessage: "User declined to answer questions.",
    context: "user-input:allow",
  });
}

export function buildClaudeApprovalTimeoutBridgeEvent(args: {
  kind: "approval" | "user_input";
  toolName: string;
  requestId: string;
  timeoutMs: number;
}): BridgeEvent {
  const seconds = Math.round(args.timeoutMs / 1000);
  const label = args.kind === "user_input" ? "answer" : "approval";
  return {
    type: "error",
    message: `Stave did not receive an ${label} decision for ${args.toolName} (request ${args.requestId}) within ${seconds}s. The tool was denied automatically so the turn could continue. If this happened while you were reviewing the request, the approval responder may have been lost — please report this with the devtools console logs.`,
    recoverable: true,
  };
}

function emitClaudeApprovalTimeoutBridgeEvent(args: {
  eventCollector: ReturnType<typeof createBoundedBridgeEventCollector>;
  onEvent?: (event: BridgeEvent) => void;
  kind: "approval" | "user_input";
  toolName: string;
  requestId: string;
  timeoutMs: number;
}) {
  const event = buildClaudeApprovalTimeoutBridgeEvent({
    kind: args.kind,
    toolName: args.toolName,
    requestId: args.requestId,
    timeoutMs: args.timeoutMs,
  });
  args.eventCollector.append(event);
  args.onEvent?.(event);
}

function toClaudeThinkingConfig(
  thinkingMode?: "adaptive" | "enabled" | "disabled",
  model?: string,
) {
  if (claudeModelForcesAdaptiveThinking(model)) return { type: "adaptive" as const };
  if (thinkingMode === "adaptive") {
    return { type: "adaptive" as const };
  }
  if (thinkingMode === "enabled") {
    return { type: "enabled" as const };
  }
  if (thinkingMode === "disabled") {
    return { type: "disabled" as const };
  }
  return undefined;
}

export function resolveClaudeAgentProgressSummaries(value?: boolean) {
  return typeof value === "boolean" ? value : undefined;
}

function resolveClaudeSettingSources(
  value?: NonNullable<StreamTurnArgs["runtimeOptions"]>["claudeSettingSources"],
) {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const normalized: SettingSource[] = [];
  value.forEach((source) => {
    if (
      (source === "user" || source === "project" || source === "local") &&
      !normalized.includes(source)
    ) {
      normalized.push(source);
    }
  });
  return normalized;
}

function resolveClaudeTaskBudget(value?: number) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return { total: Math.floor(value) };
}

/**
 * An explicit fallback wins. Otherwise the catalog default applies at runtime,
 * like Codex: callers that build runtime options without settings (Background
 * AI lanes, read-only prompts, delegated runs) still get Opus 5.5 -> 4.8 and
 * Haiku 5.5 -> 4.5. Claude Code switches to it when the primary model is
 * unavailable, including a CLI too old for the model.
 */
export function resolveClaudeFallbackModel(args: {
  model?: string;
  fallbackModel?: string;
}) {
  const model = args.model?.trim();
  const configured =
    args.fallbackModel?.trim() ||
    (model ? resolveDefaultClaudeFallbackModel({ model }) : undefined);
  const fallbackModels = (configured ?? "")
    .split(",")
    .map((candidate) => candidate.trim())
    .filter(
      (candidate, index, entries) =>
        candidate.length > 0 &&
        candidate !== model &&
        entries.indexOf(candidate) === index,
    );
  return fallbackModels.length > 0 ? fallbackModels.join(",") : undefined;
}

function resolveClaudePluginConfigs(value?: readonly string[]) {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const plugins = value
    .map((pluginPath) => pluginPath.trim())
    .filter(
      (pluginPath, index, entries) =>
        pluginPath.length > 0 && entries.indexOf(pluginPath) === index,
    )
    .map((pluginPath) => ({
      type: "local" as const,
      path: pluginPath,
      skipMcpDiscovery: true,
    }));
  return plugins.length > 0 ? plugins : undefined;
}

export function buildClaudeQueryOptions(args: {
  onProcessSpawned?: (process: ChildProcess) => void;
  resourceOwner?: { workspaceId?: string; taskId?: string };
  cwd: string;
  claudeExecutablePath: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  permissionMode?: ClaudePermissionMode;
  resume?: string;
  systemPrompt?: string | string[];
  includePartialMessages?: boolean;
  promptSuggestions?: boolean;
  /**
   * Set only by the conversation turn. Gates subagent registration so utility
   * and control queries sharing these runtime options never spend one.
   */
  subagentsEligible?: boolean;
  canUseTool?: CanUseTool;
  mcpServers?: Record<string, McpServerConfig>;
  /**
   * Resolved `<name>@<marketplace>` → enabled map for CLI-installed plugins,
   * from `resolveClaudeEnabledPluginsForQuery`. Applied through the SDK's inline
   * settings so marketplace installs load without widening `settingSources`.
   */
  enabledPlugins?: Record<string, boolean>;
  onElicitation?: OnElicitation;
  onUserDialog?: OnUserDialog;
  secondaryReadOnly?: boolean;
  providerBrowserRequested?: boolean;
  providerBrowserAutoFallback?: boolean;
  /**
   * Env vars for bound vault secrets, resolved in the main process. Spread into
   * the SDK subprocess env so the agent's Bash tool can read them. Passed only
   * for the primary user turn — never for introspection or aux queries — which
   * keeps secrets out of diagnostics and analysis subprocesses by construction.
   */
  secretEnv?: Record<string, string>;
}): Options {
  const gateway = currentClaudeGateway(args.runtimeOptions?.claudeAccountProfileId);
  if (gateway) {
    const model = validateClaudeGatewayModel(args.runtimeOptions?.model, args.runtimeOptions?.claudeAccountProfileId);
    const claudeFallbackModel = args.runtimeOptions?.claudeFallbackModel?.split(",").filter(Boolean)
      .map(fallback => validateClaudeGatewayModel(fallback.trim(), args.runtimeOptions?.claudeAccountProfileId)).join(",");
    args = { ...args, runtimeOptions: { ...args.runtimeOptions, model, claudeFallbackModel, claudeSettingSources: [] } };
  }
  const permissionMode =
    args.permissionMode ??
    resolveClaudePermissionMode({
      runtimeValue: args.runtimeOptions?.claudePermissionMode,
      envValue: process.env.STAVE_CLAUDE_PERMISSION_MODE?.trim(),
      fallback: "acceptEdits",
    });
  const allowDangerouslySkipPermissions =
    args.runtimeOptions?.claudeAllowDangerouslySkipPermissions ??
    parseBooleanEnv({
      value: process.env.STAVE_CLAUDE_ALLOW_DANGEROUSLY_SKIP_PERMISSIONS,
      fallback: permissionMode === "bypassPermissions",
    });
  // Restrictive only, so it overrides the sandbox toggles rather than merging
  // with them: a read-only delegated task must not depend on the user's setting.
  const claudeSandboxReadOnly =
    args.runtimeOptions?.claudeSandboxReadOnly === true;
  const claudeSandboxEnabled =
    claudeSandboxReadOnly ||
    (args.runtimeOptions?.claudeSandboxEnabled ??
      parseBooleanEnv({
        value: process.env.STAVE_CLAUDE_SANDBOX_ENABLED,
        fallback: false,
      }));
  const claudeAllowUnsandboxedCommands =
    !claudeSandboxReadOnly &&
    (args.runtimeOptions?.claudeAllowUnsandboxedCommands ??
      parseBooleanEnv({
        value: process.env.STAVE_CLAUDE_ALLOW_UNSANDBOXED_COMMANDS,
        fallback: true,
      }));
  const credentialFiles = Array.from(
    new Set(
      (args.runtimeOptions?.claudeSandboxCredentialFiles ?? [])
        .map((entry) => entry.trim())
        .filter(Boolean),
    ),
  );
  const credentialEnvVars = Array.from(
    new Set(
      (args.runtimeOptions?.claudeSandboxCredentialEnvVars ?? [])
        .map((entry) => entry.trim())
        .filter((entry) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(entry)),
    ),
  );
  const sandboxCredentials =
    credentialFiles.length > 0 || credentialEnvVars.length > 0
      ? {
          ...(credentialFiles.length > 0
            ? {
                files: credentialFiles.map((credentialPath) => ({
                  path: credentialPath,
                  mode: "deny" as const,
                })),
              }
            : {}),
          ...(credentialEnvVars.length > 0
            ? {
                envVars: credentialEnvVars.map((name) => ({
                  name,
                  mode: "deny" as const,
                })),
              }
            : {}),
        }
      : undefined;
  const thinking = toClaudeThinkingConfig(
    args.runtimeOptions?.claudeThinkingMode,
    args.runtimeOptions?.model,
  );
  const agentProgressSummaries = resolveClaudeAgentProgressSummaries(
    args.runtimeOptions?.claudeAgentProgressSummaries,
  );
  const settingSources = resolveClaudeSettingSources(
    args.runtimeOptions?.claudeSettingSources,
  );
  const taskBudget = resolveClaudeTaskBudget(
    args.runtimeOptions?.claudeTaskBudgetTokens,
  );
  const disallowedTools = resolveClaudeDisallowedTools({
    runtimeDisallowedTools: args.runtimeOptions?.nativeSubagents?.length === 0
      ? [...(args.runtimeOptions.claudeDisallowedTools ?? []), "Agent", "Task"]
      : args.runtimeOptions?.claudeDisallowedTools,
  });
  const pluginConfigs = resolveClaudePluginConfigs(
    args.runtimeOptions?.claudePluginPaths,
  );
  // Opt-in rather than inferred: utility and control queries share the
  // caller's runtime options but must never spend a subagent, and a secondary
  // read-only run exists only to observe.
  const subagentAgents =
    args.subagentsEligible && !args.secondaryReadOnly
      ? buildClaudeNativeSubagentAgents({
          runtimeOptions: args.runtimeOptions,
          permissionMode,
        })
      : undefined;
  if (gateway) for (const subagent of Object.values(subagentAgents ?? {}))
    if (subagent.model && subagent.model !== "inherit") subagent.model = validateClaudeGatewayModel(subagent.model, args.runtimeOptions?.claudeAccountProfileId);
  const fallbackModel = resolveClaudeFallbackModel({
    model: args.runtimeOptions?.model,
    fallbackModel: args.runtimeOptions?.claudeFallbackModel,
  });
  // Flag-layer settings. `enabledPlugins` lives here (not in `plugins`, which
  // only takes local paths) so CLI/marketplace installs load with their
  // marketplace identity intact, and so an explicit `false` can switch off a
  // plugin that the user/project/local cascade enables.
  const enabledPlugins =
    !args.secondaryReadOnly &&
    args.enabledPlugins &&
    Object.keys(args.enabledPlugins).length > 0
      ? args.enabledPlugins
      : undefined;
  const fastMode = claudeFastModeEnabled(args.runtimeOptions?.claudeFastMode, args.runtimeOptions?.model);
  const settings = args.secondaryReadOnly
    ? {
        ...(fastMode ? { fastMode: true } : {}),
        permissions: {
          deny: [
            "Edit(*)",
            "Write(*)",
            "NotebookEdit(*)",
            "WebFetch(*)",
            "WebSearch",
          ],
        },
      }
    : fastMode || enabledPlugins
      ? {
          ...(fastMode ? { fastMode: true } : {}),
          ...(enabledPlugins ? { enabledPlugins } : {}),
        }
      : undefined;
  const sandbox = args.secondaryReadOnly
    ? {
        enabled: true,
        failIfUnavailable: true,
        allowUnsandboxedCommands: false,
        network: {
          deniedDomains: ["*"],
          allowAllUnixSockets: false,
          allowLocalBinding: false,
        },
        // Deny writes to the workspace rather than the filesystem root: the
        // CLI records each command's working directory in its temp dir, and a
        // root-wide deny turns every Bash result into an error. Outside the
        // workspace the sandbox already allows no writes beyond that temp dir.
        filesystem: {
          denyWrite: [path.resolve(args.cwd)],
        },
        ...(sandboxCredentials ? { credentials: sandboxCredentials } : {}),
      }
    : {
        enabled: claudeSandboxEnabled,
        allowUnsandboxedCommands: claudeAllowUnsandboxedCommands,
        // Fail closed and never treat "sandboxed" as approval, so only the
        // turn's explicit allowlist runs; workspace writes are denied either way
        // (see the read-only secondary sandbox above for why not the root).
        ...(claudeSandboxReadOnly
          ? {
              failIfUnavailable: true,
              autoAllowBashIfSandboxed: false,
              filesystem: { denyWrite: [path.resolve(args.cwd)] },
            }
          : {}),
        ...(sandboxCredentials ? { credentials: sandboxCredentials } : {}),
      };

  return {
    permissionMode,
    ...(permissionMode === "bypassPermissions"
      ? { allowDangerouslySkipPermissions }
      : {}),
    ...(args.resume ? { resume: args.resume } : {}),
    ...(args.includePartialMessages ? { includePartialMessages: true } : {}),
    // The Settings toggle can only turn suggestions off. Callers that pass
    // `false` (aux lanes, secondary runs, control queries) must stay off even
    // when the user's setting is on, otherwise every background query would
    // spend a suggestion request nobody can see.
    promptSuggestions:
      args.promptSuggestions === true
        ? (args.runtimeOptions?.claudePromptSuggestions ?? true)
        : false,
    cwd: args.cwd,
    ...(args.resourceOwner ? { spawnClaudeCodeProcess: (options: Parameters<NonNullable<Options["spawnClaudeCodeProcess"]>>[0]) => {
      const child = spawnResourceProcess(options.command, options.args, {
        cwd: options.cwd, env: options.env, signal: options.signal,
        stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
      });
      args.onProcessSpawned?.(child);
      if (child.pid) {
        const pid = child.pid;
        retainResourceProcessOwner(pid, args.resourceOwner ?? {});
        child.once("exit", () => forgetResourceProcess(pid));
        child.once("error", () => forgetResourceProcess(pid));
      }
      return child;
    } } : {}),
    extraArgs: args.providerBrowserRequested && args.runtimeOptions?.providerBrowserBackend !== "browse"
      ? { chrome: null }
      : { "no-chrome": null },
    ...(args.runtimeOptions?.model ? { model: args.runtimeOptions.model } : {}),
    ...(fallbackModel ? { fallbackModel } : {}),
    ...(args.systemPrompt ? { systemPrompt: args.systemPrompt } : {}),
    ...(typeof args.runtimeOptions?.claudeMaxTurns === "number"
      ? { maxTurns: args.runtimeOptions.claudeMaxTurns }
      : {}),
    ...(typeof args.runtimeOptions?.claudeMaxBudgetUsd === "number"
      ? { maxBudgetUsd: args.runtimeOptions.claudeMaxBudgetUsd }
      : {}),
    ...(taskBudget ? { taskBudget } : {}),
    ...(args.runtimeOptions?.claudeEffort &&
    modelAcceptsExplicitEffort({
      providerId: "claude-code",
      model: args.runtimeOptions.model ?? "",
    })
      ? { effort: args.runtimeOptions.claudeEffort }
      : {}),
    ...(thinking ? { thinking } : {}),
    ...(agentProgressSummaries !== undefined ? { agentProgressSummaries } : {}),
    ...(typeof args.runtimeOptions?.claudeForwardSubagentText === "boolean"
      ? { forwardSubagentText: args.runtimeOptions.claudeForwardSubagentText }
      : {}),
    ...(typeof args.runtimeOptions?.claudeEnableFileCheckpointing === "boolean"
      ? {
          enableFileCheckpointing:
            args.runtimeOptions.claudeEnableFileCheckpointing,
        }
      : {}),
    ...(args.resume && args.runtimeOptions?.claudeForkSession
      ? { forkSession: true }
      : {}),
    ...(args.resume && args.runtimeOptions?.claudeResumeSessionAt
      ? { resumeSessionAt: args.runtimeOptions.claudeResumeSessionAt }
      : {}),
    ...(typeof args.runtimeOptions?.claudeStrictMcpConfig === "boolean"
      ? { strictMcpConfig: args.runtimeOptions.claudeStrictMcpConfig }
      : {}),
    ...(args.runtimeOptions?.claudeAllowedTools
      ? { allowedTools: args.runtimeOptions.claudeAllowedTools }
      : {}),
    ...(disallowedTools.length > 0 ? { disallowedTools } : {}),
    ...(args.runtimeOptions?.claudeSkills
      ? { skills: args.runtimeOptions.claudeSkills }
      : {}),
    ...(pluginConfigs ? { plugins: pluginConfigs } : {}),
    ...(args.runtimeOptions?.claudeAgentName
      ? { agent: args.runtimeOptions.claudeAgentName }
      : {}),
    // The task agent's in-turn subagents. Deliberately `agents` (available to
    // call) and not `agent` (replaces the main loop): the lead stays in charge.
    ...(subagentAgents ? { agents: subagentAgents } : {}),
    ...(settingSources !== undefined ? { settingSources } : {}),
    // SubagentStart delivers scratch instructions after Claude approves the call.
    hooks: {
      PreToolUse: [
        {
          matcher: "^AskUserQuestion$",
          hooks: [claudeAskUserQuestionPreToolUseHook],
        },
        {
          matcher: "^Agent$",
          hooks: [createClaudeSubagentPreToolUseHook({ permissionMode })],
        },
      ],
      SubagentStart: [{
        hooks: [createClaudeSubagentStartHook(args.secondaryReadOnly ? {} : { scratchRoot: args.cwd })],
      }],
      ...(args.providerBrowserRequested
        ? {
            PostToolUse: [
              {
                matcher: "^WebFetch$",
                hooks: [args.runtimeOptions?.providerBrowserBackend === "browse"
                  ? createClaudeWebFetchAuthWallPostToolUseHook("Stave: this fetch hit an authentication wall. Use the browse MCP tools with the signed-in session; do not replay writes or inspect credentials. If tools are missing, report browse is not installed or connected and point to Settings > Browser. Do not substitute Lens.")
                  : claudeWebFetchAuthWallBrowserAttachedPostToolUseHook],
              },
            ],
          }
        : args.providerBrowserAutoFallback
          ? {
              PostToolUse: [
                {
                  matcher: "^WebFetch$",
                  hooks: [claudeWebFetchAuthWallPostToolUseHook],
                },
              ],
            }
          : {}),
    },
    ...(args.canUseTool ? { canUseTool: args.canUseTool } : {}),
    ...(!args.secondaryReadOnly && args.onElicitation
      ? { onElicitation: args.onElicitation }
      : {}),
    ...(!args.secondaryReadOnly && args.onUserDialog
      ? {
          onUserDialog: args.onUserDialog,
          supportedDialogKinds: ["refusal_fallback_prompt"],
        }
      : {}),
    ...(args.mcpServers ? { mcpServers: args.mcpServers } : {}),
    ...(args.secondaryReadOnly
      ? {
          persistSession: false,
          plugins: [],
        }
      : {}),
    // Only the bundled CLI is guaranteed to support settings over stdin (2.1.327+).
    settingsDelivery: args.claudeExecutablePath ? "argv" : "initialize",
    ...(settings ? { settings } : {}),
    sandbox,
    // The reserved-key filter and runtime-owned spreads keep bound secrets
    // from overriding runtime variables, including ones not emitted this turn.
    env: {
      ...stripReservedSecretEnvNames(args.secretEnv),
      ...buildClaudeEnv({
        executablePath: args.claudeExecutablePath,
        cwd: args.cwd,
        accountProfileId: args.runtimeOptions?.claudeAccountProfileId,
        // Forward the shell variables the plugins this query loads reference.
        enabledPlugins: resolveClaudePluginLoadDecision({ enabledPlugins: args.enabledPlugins, mode: args.runtimeOptions?.claudePluginMode, secondaryReadOnly: args.secondaryReadOnly }),
      }),
      ...claudeNativePlanEnv(args.runtimeOptions, args.secondaryReadOnly),
    },
    ...(args.claudeExecutablePath.length > 0
      ? { pathToClaudeCodeExecutable: args.claudeExecutablePath }
      : {}),
    // Last, so no option above brings a tool or an MCP server back.
    ...(isToolsDisabledTurn(args.runtimeOptions) ? CLAUDE_TOOLLESS_QUERY_OPTIONS : {}),
  };
}

type ClaudeMcpRecentError = {
  message: string;
  occurredAt: number;
};

const claudeMcpRecentErrorByServer = new Map<string, ClaudeMcpRecentError>();

function toClaudeMcpRecentErrorKey(args: {
  scopeKey: string;
  serverName: string;
}) {
  return `${args.scopeKey}\u0000${args.serverName}`;
}

function rememberClaudeMcpError(args: {
  scopeKey: string;
  serverName: string;
  error: string;
}) {
  const message = sanitizeTextField({
    value: sanitizeMcpDiagnosticText(args.error),
    label: "Claude MCP error",
    maxChars: 2_000,
  });
  if (!message) {
    return;
  }
  claudeMcpRecentErrorByServer.set(toClaudeMcpRecentErrorKey(args), {
    message,
    occurredAt: Date.now(),
  });
}

function toClaudeMcpServerStatusSnapshot(
  status: McpServerStatus,
  options?: { scopeKey?: string; checkedAt?: number },
): ClaudeMcpServerStatusSnapshot {
  const error = status.error
    ? sanitizeTextField({
        value: sanitizeMcpDiagnosticText(status.error),
        label: "Claude MCP error",
        maxChars: 2_000,
      })
    : undefined;
  if (options?.scopeKey && error) {
    rememberClaudeMcpError({
      scopeKey: options.scopeKey,
      serverName: status.name,
      error,
    });
  }
  const recentError = options?.scopeKey
    ? claudeMcpRecentErrorByServer.get(
        toClaudeMcpRecentErrorKey({
          scopeKey: options.scopeKey,
          serverName: status.name,
        }),
      )
    : undefined;

  return {
    name: status.name,
    status: status.status,
    ...(error ? { error } : {}),
    ...(recentError
      ? {
          lastError: recentError.message,
          lastErrorAt: recentError.occurredAt,
        }
      : {}),
    ...(options?.checkedAt ? { statusUpdatedAt: options.checkedAt } : {}),
    ...(status.scope ? { scope: status.scope } : {}),
    ...(Array.isArray(status.tools) ? { toolCount: status.tools.length } : {}),
  };
}

function toClaudePluginReloadSnapshot(reload: SDKControlReloadPluginsResponse) {
  return {
    commandCount: reload.commands.length,
    agentCount: reload.agents.length,
    plugins: reload.plugins.map((plugin) => ({
      name: plugin.name,
      path: plugin.path,
      ...(plugin.source ? { source: plugin.source } : {}),
    })),
    mcpServers: reload.mcpServers.map((status) => toClaudeMcpServerStatusSnapshot(status)),
    errorCount: reload.error_count,
  };
}

// ── Subagent progress tracking ────────────────────────────────────────────────
// Correlates task_progress SDK messages with their originating subagent
// tool_use_id using hook metadata (agent_id) when available, falling back to
// the most recent active built-in Agent or legacy Task tool call.

function extractStringField(
  obj: Record<string, unknown> | null | undefined,
  key: string,
): string | undefined {
  if (!obj || typeof obj !== "object") {
    return undefined;
  }
  const val = obj[key];
  return typeof val === "string" && val.trim().length > 0
    ? val.trim()
    : undefined;
}

function isClaudeSubagentToolName(name: string): boolean {
  const normalizedToolName = name.trim().toLowerCase();
  return normalizedToolName === "agent" || normalizedToolName === "task";
}

export type SubagentProgressResolvedBy =
  "tool_use_id" | "agent_id" | "task_id" | "subagent" | "only_pending" | "unresolved";

export type SubagentProgressResolution = {
  /** Subagent tool_use_id the progress belongs to, when one could be found. */
  toolUseId?: string;
  /** Subagent the SDK reports in task_id. */
  agentId?: string;
  /** Hook-reported agent inside which the tool call ran. */
  ownerAgentId?: string;
  resolvedBy: SubagentProgressResolvedBy;
};

type TrackedSubagent = {
  subagentType?: string;
  description?: string;
  /** Waiting for its tool_result. */
  pending: boolean;
  /** Moved to the background: its tool_result returned, the subagent runs on. */
  backgrounded: boolean;
};

function addId(idsByToolUseId: Map<string, Set<string>>, toolUseId: string, id: string): void {
  const ids = idsByToolUseId.get(toolUseId) ?? new Set<string>();
  ids.add(id);
  idsByToolUseId.set(toolUseId, ids);
}

function parseToolInputRecord(input: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(input);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Routes Claude `task_progress` to the Agent or Task call it is about.
 *
 * Progress that names anything (tool_use_id, agent_id, task_id, subagent_type,
 * description) is matched by the strongest name it carries, against every
 * subagent of this turn, including finished and backgrounded ones. A name that
 * matches no call, or matches a finished call, stays unassigned. Only progress
 * that names nothing may go to the one running subagent. Progress that names a
 * run (`run_id`) also must come from the run its call ran as.
 */
export class SubagentProgressTracker {
  private readonly toolUseIdToAgentId = new Map<string, string>();
  private readonly subagents = new Map<string, TrackedSubagent>();
  /** Every id a call was named by, kept after it finishes: tool_use_id → ids. */
  private readonly taskIdsByToolUseId = new Map<string, Set<string>>();
  private readonly agentIdsByToolUseId = new Map<string, Set<string>>();
  /** The run a call's subagent ran as: a resumed subagent keeps its task id and gets a new run id. */
  private readonly runIdsByToolUseId = new Map<string, Set<string>>();

  /**
   * Call for every BridgeEvent that is about to be emitted so the tracker can
   * record built-in Agent and legacy Task tool starts and completions.
   */
  trackEvent(event: BridgeEvent): void {
    if (
      event.type === "tool" &&
      isClaudeSubagentToolName(event.toolName) &&
      event.toolUseId
    ) {
      const existing = this.subagents.get(event.toolUseId);
      const input = parseToolInputRecord(event.input);
      const subagentType = extractStringField(input, "subagent_type") ?? existing?.subagentType;
      const description = extractStringField(input, "description") ?? existing?.description;
      this.subagents.set(event.toolUseId, {
        pending: existing ? existing.pending : true,
        backgrounded: existing?.backgrounded ?? false,
        ...(subagentType ? { subagentType } : {}),
        ...(description ? { description } : {}),
      });
    }
    if (event.type === "tool_result" && !event.isPartial) {
      const subagent = this.subagents.get(event.tool_use_id);
      if (subagent) subagent.pending = false;
      this.toolUseIdToAgentId.delete(event.tool_use_id);
    }
  }

  /**
   * Record ids from hook and task lifecycle messages so later task_progress
   * can be matched by identity.
   */
  processRawMessage(message: Record<string, unknown>): void {
    const type = message.subtype ?? message.type;
    if (type === "task_started" || type === "task_updated" || type === "task_notification") {
      this.processTaskMessage(type, message);
      return;
    }
    if (
      type !== "hook_started" &&
      type !== "hook_response" &&
      type !== "hook_progress"
    ) {
      return;
    }
    const input =
      typeof message.input === "object" && message.input !== null
        ? (message.input as Record<string, unknown>)
        : null;

    const agentId =
      extractStringField(message, "agent_id") ??
      extractStringField(input, "agent_id");
    const toolUseId =
      extractStringField(message, "tool_use_id") ??
      extractStringField(input, "tool_use_id");

    if (agentId && toolUseId) {
      this.toolUseIdToAgentId.set(toolUseId, agentId);
      addId(this.agentIdsByToolUseId, toolUseId, agentId);
    }
  }

  private processTaskMessage(type: string, message: Record<string, unknown>): void {
    const taskId = extractStringField(message, "task_id");
    if (!taskId) return;
    const toolUseId = extractStringField(message, "tool_use_id");
    const runId = extractStringField(message, "run_id");
    if (toolUseId) addId(this.taskIdsByToolUseId, toolUseId, taskId);
    if (toolUseId && runId) addId(this.runIdsByToolUseId, toolUseId, runId);
    const [owner] = this.ofRun(this.named(this.taskIdsByToolUseId, taskId), runId);
    const subagent = owner ? this.subagents.get(owner) : undefined;
    if (!subagent) return;
    const patch = typeof message.patch === "object" && message.patch !== null
      ? (message.patch as Record<string, unknown>)
      : null;
    if (message.is_backgrounded === true || patch?.is_backgrounded === true) {
      subagent.backgrounded = true;
    }
    if (type === "task_notification") subagent.backgrounded = false;
  }

  /**
   * Reverse of the hook mapping: which subagent did hook metadata say this tool
   * call ran *inside*. This is an `ownerAgentId` — it points up at the worker
   * that emitted the call, never down at a worker the call spawned. Returns
   * undefined when nothing named it; callers must not substitute a guess.
   */
  resolveOwnerAgentId(toolUseId: string | undefined): string | undefined {
    if (!toolUseId) {
      return undefined;
    }
    return this.toolUseIdToAgentId.get(toolUseId);
  }

  resolveProgress(
    progressMessage: Record<string, unknown>,
  ): SubagentProgressResolution {
    const directToolUseId = extractStringField(progressMessage, "tool_use_id");
    const messageAgentId = extractStringField(progressMessage, "agent_id");
    // SDKTaskProgressMessage.task_id: the subagent the progress reports on.
    const taskAgentId = extractStringField(progressMessage, "task_id");
    const subagentType = extractStringField(progressMessage, "subagent_type");
    const description = extractStringField(progressMessage, "description");
    const runId = extractStringField(progressMessage, "run_id");
    const about = taskAgentId ? { agentId: taskAgentId } : {};
    const unresolved: SubagentProgressResolution = { ...about, resolvedBy: "unresolved" };

    // The strongest name the progress carries decides; a weaker one is never
    // tried after a stronger one failed.
    let candidates: string[];
    let resolvedBy: SubagentProgressResolvedBy;
    if (directToolUseId) {
      candidates = this.subagents.has(directToolUseId) ? [directToolUseId] : [];
      resolvedBy = "tool_use_id";
      if (taskAgentId && candidates.length === 1) addId(this.taskIdsByToolUseId, directToolUseId, taskAgentId);
      if (runId && candidates.length === 1) addId(this.runIdsByToolUseId, directToolUseId, runId);
    } else if (messageAgentId) {
      candidates = this.ofRun(this.named(this.agentIdsByToolUseId, messageAgentId), runId);
      resolvedBy = "agent_id";
    } else if (taskAgentId) {
      candidates = this.ofRun(this.named(this.taskIdsByToolUseId, taskAgentId), runId);
      resolvedBy = "task_id";
    } else if (subagentType || description) {
      candidates = this.ofRun(this.matching((subagent) =>
        (!subagentType || subagent.subagentType === subagentType) &&
        (!description || subagent.description === description)), runId);
      resolvedBy = "subagent";
    } else {
      // Names nothing: only the one running subagent can own it.
      const running = this.ofRun(this.matching((subagent) => subagent.pending), runId);
      return running.length === 1 ? { toolUseId: running[0], resolvedBy: "only_pending" } : unresolved;
    }

    const toolUseId = candidates.length === 1 ? candidates[0]! : undefined;
    const subagent = toolUseId ? this.subagents.get(toolUseId) : undefined;
    // A finished call's late progress revives nothing.
    if (!toolUseId || !subagent || !(subagent.pending || subagent.backgrounded)) return unresolved;
    const ownerAgentId = subagent.pending ? messageAgentId ?? this.toolUseIdToAgentId.get(toolUseId) : messageAgentId;
    return { toolUseId, ...about, ...(ownerAgentId ? { ownerAgentId } : {}), resolvedBy };
  }

  /** Subagent calls the id was reported for. */
  private named(idsByToolUseId: Map<string, Set<string>>, id: string): string[] {
    return this.matching((_, toolUseId) => idsByToolUseId.get(toolUseId)?.has(id) === true);
  }

  /** A frame naming a run belongs only to a call of that run: an earlier run's late frame never reaches the resumed call. */
  private ofRun(toolUseIds: string[], runId: string | undefined): string[] {
    return runId ? toolUseIds.filter((toolUseId) => this.runIdsByToolUseId.get(toolUseId)?.has(runId) === true) : toolUseIds;
  }

  private matching(predicate: (subagent: TrackedSubagent, toolUseId: string) => boolean): string[] {
    return [...this.subagents].flatMap(([toolUseId, subagent]) => predicate(subagent, toolUseId) ? [toolUseId] : []);
  }

  /**
   * Backwards-compatible accessor: the resolved tool_use_id only, with the same
   * precedence as `resolveProgress`.
   */
  resolveToolUseId(
    progressMessage: Record<string, unknown>,
  ): string | undefined {
    return this.resolveProgress(progressMessage).toolUseId;
  }
}

export function buildClaudeSubagentProgressEvent(args: {
  summary: string;
  resolution: SubagentProgressResolution;
}): BridgeEvent {
  return {
    type: "subagent_progress",
    toolUseId: args.resolution.toolUseId,
    content: args.summary,
    ...(args.resolution.agentId ? { agentId: args.resolution.agentId } : {}),
    ...(args.resolution.ownerAgentId ? { ownerAgentId: args.resolution.ownerAgentId } : {}),
    ...(args.resolution.toolUseId ? { binding: "authoritative" as const } : {}),
  };
}

function toProviderSlashCommand(command: SlashCommand) {
  return {
    name: command.name,
    command: `/${command.name}`,
    description: command.description,
    ...(command.argumentHint ? { argumentHint: command.argumentHint } : {}),
  };
}

/** Keep turn-time usage observations owned by the runtime adapter. */
export function mapClaudeMessageToEvents(
  args: Parameters<typeof mapClaudeEvents>[0],
): BridgeEvent[] {
  if (args.message.type === "rate_limit_event" && args.message.rate_limit_info) {
    recordClaudeRateLimitObservation({
      observation: args.message.rate_limit_info,
    });
  }
  return mapClaudeEvents(args);
}

export type { ClaudeOwnerAgentIdResolver } from "./claude-event-mapping";

export function resolveClaudeTurnStopReason(args: {
  message: ClaudeIncomingMessage;
  currentStopReason?: string;
}): string | undefined {
  if (args.message.type === "rate_limit_event" && args.message.rate_limit_info?.status === "rejected") return "usage_limit";
  if (args.message.type === "result") {
    const result = args.message as SDKResultMessage;
    // A cancellation stays a cancellation. On an error result the CLI copies
    // the synthetic error message's stop_reason (often `stop_sequence`), so
    // usage-limit evidence wins over it; a successful result keeps its own.
    if (result.stop_reason && classifyProviderTurnStopReason(result.stop_reason) === "cancelled") return result.stop_reason;
    if (result.is_error && (args.currentStopReason === "usage_limit" ||
        isUsageLimitErrorText(JSON.stringify((result as { errors?: string[]; result?: string }).errors ?? (result as { result?: string }).result ?? "")))) return "usage_limit";
    if (result.stop_reason && !["failed", "runtime_failure", "error"].includes(result.stop_reason)) return result.stop_reason;
    return (
      result.stop_reason ??
      (result.is_error ? "runtime_failure" : args.currentStopReason === "usage_limit" ? undefined : args.currentStopReason)
    );
  }

  if (args.message.type === "assistant") {
    const error = (args.message as SDKAssistantMessage).error;
    if (error === "authentication_failed" || error === "billing_error") {
      return "runtime_failure";
    }
  }

  if (args.message.type === "error") {
    return "runtime_failure";
  }

  return args.currentStopReason;
}

export function resolveClaudeStreamTerminalStopReason(args: {
  abortRequested: boolean;
  currentStopReason?: string;
}): string | undefined {
  return args.abortRequested ? "user_abort" : args.currentStopReason;
}

export function buildClaudeReadOnlyPromptOptions(args: {
  cwd: string;
  model: string;
  effort?: NonNullable<
    NonNullable<StreamTurnArgs["runtimeOptions"]>["claudeEffort"]
  >;
  abortController: AbortController;
  claudeExecutablePath: string;
  resumeSessionId?: string;
}): Options {
  const model = validateClaudeGatewayModel(args.model);
  const fallbackModel = resolveClaudeFallbackModel({ model });
  return {
    abortController: args.abortController,
    cwd: args.cwd,
    model,
    ...(fallbackModel ? { fallbackModel } : {}),
    ...(args.effort &&
    modelAcceptsExplicitEffort({
      providerId: "claude-code",
      model: args.model,
    })
      ? { effort: args.effort }
      : {}),
    maxTurns: 1,
    permissionMode: "dontAsk",
    tools: [],
    allowedTools: [],
    skills: [],
    settingSources: [],
    settingsDelivery: args.claudeExecutablePath ? "argv" : "initialize",
    strictMcpConfig: true,
    mcpServers: {},
    sandbox: {
      enabled: true,
      allowUnsandboxedCommands: false,
    },
    // Strict with no servers: forward no MCP-referenced (plugin) variables.
    env: buildClaudeEnv({ executablePath: args.claudeExecutablePath, cwd: args.cwd, mcpConfigPaths: [] }),
    ...(args.claudeExecutablePath
      ? { pathToClaudeCodeExecutable: args.claudeExecutablePath }
      : {}),
    ...(args.resumeSessionId ? { resume: args.resumeSessionId } : {}),
  };
}

export type { ClaudeReadOnlyPromptProgress } from "./claude-read-only-prompt-stream";

export async function runClaudeReadOnlyPrompt(args: {
  cwd?: string;
  prompt: string;
  model: string;
  effort?: NonNullable<
    NonNullable<StreamTurnArgs["runtimeOptions"]>["claudeEffort"]
  >;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  signal?: AbortSignal;
  /** Resumes an isolated read-only lane without sharing the primary session. */
  resumeSessionId?: string;
  /**
   * Caller-facing name used in failure text. This helper is shared by
   * commit-message generation, task naming and route classification.
   */
  label?: string;
  /** Provider-safe progress metadata used by bounded callers for diagnostics. */
  onProgress?: (progress: ClaudeReadOnlyPromptProgress) => void;
}): Promise<ClaudeReadOnlyPromptResult> {
  const runtimeCwd =
    args.cwd && path.isAbsolute(args.cwd) ? args.cwd : process.cwd();
  const label = args.label?.trim() || DEFAULT_READ_ONLY_PROMPT_LABEL;
  const abortController = new AbortController();
  const abort = () => abortController.abort();
  if (args.signal?.aborted) {
    return { ok: false, aborted: true, detail: `${label} was aborted.` };
  }
  args.signal?.addEventListener("abort", abort, { once: true });

  let stream: Query | null = null;
  try {
    args.onProgress?.({ stage: "loading_runtime" });
    const mod = await getPrewarmedSdkModule();
    const queryFn = (
      mod as { query?: typeof import("@anthropic-ai/claude-agent-sdk").query }
    ).query;
    if (!queryFn) {
      return {
        ok: false,
        detail: "Claude SDK query() is unavailable.",
      };
    }

    const claudeExecutablePath = resolveClaudeRuntimeExecutablePath({
      runtimeOptions: args.runtimeOptions,
    });
    const options = buildClaudeReadOnlyPromptOptions({
      abortController,
      cwd: runtimeCwd,
      model: args.model,
      effort: args.effort,
      claudeExecutablePath,
      resumeSessionId: args.resumeSessionId,
    });
    stream = queryFn({ prompt: args.prompt, options }) as Query;
    args.onProgress?.({ stage: "waiting_for_result" });

    // `await` is load-bearing: with a bare `return <promise>` inside this try
    // block the `finally` runs `stream.close()` before the stream has been
    // consumed, killing the query mid-flight so every read-only prompt
    // resolved to "ended without a result" — silently, which left auto task
    // titles stuck on "New Task".
    const result = await consumeClaudeReadOnlyPromptStream({
      stream,
      label,
      onProgress: args.onProgress,
    });
    return {
      ...result,
      ...(result.nativeSessionId
        ? {
            sessionReused: Boolean(
              args.resumeSessionId &&
              result.nativeSessionId === args.resumeSessionId,
            ),
          }
        : {}),
    };
  } catch (error) {
    if (
      abortController.signal.aborted ||
      (error instanceof Error && error.name === "AbortError")
    ) {
      return { ok: false, aborted: true, detail: `${label} was aborted.` };
    }
    return {
      ok: false,
      detail: `Claude ${label} failed: ${toText(error)}`,
    };
  } finally {
    args.signal?.removeEventListener("abort", abort);
    stream?.close();
  }
}

export { forkClaudeSession, renameClaudeSession } from "../provider-accounts/claude-session-operations";

const sessionIdByTask = new Map<string, string>();
const sessionMcpScopeByTask = new Map<string, string>();
const activeRunByTask = new Map<string, Promise<void>>();
const claudeMcpConfigRefreshTracker = new McpConfigRefreshTracker();
const freshClaudeSessionScopes = new Set<string>();

const CLAUDE_COMMAND_CATALOG_TIMEOUT_MS = 15_000;

/**
 * In-flight catalog probes, keyed by the inputs that can change the result.
 *
 * The probe spawns a `claude` subprocess that connects every configured MCP
 * server, so overlapping probes mean duplicated remote connector handshakes
 * (Figma, Slack) competing with the real turn's. Collapsing concurrent callers
 * onto one promise keeps that to a single subprocess.
 */
const claudeCommandCatalogInFlight = new Map<
  string,
  Promise<ClaudeCommandCatalogResult>
>();

interface ClaudeCommandCatalogResult {
  ok: boolean;
  supported: boolean;
  commands: ReturnType<typeof toProviderSlashCommand>[];
  detail: string;
}

function toClaudeCommandCatalogKey(args: {
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}) {
  const settingSources = args.runtimeOptions?.claudeSettingSources;
  const pluginOverrides = args.runtimeOptions?.claudePluginOverrides ?? {};
  return JSON.stringify([
    currentProviderAccountId("claude-code"),
    args.cwd && path.isAbsolute(args.cwd) ? args.cwd : process.cwd(),
    args.runtimeOptions?.claudeBinaryPath ?? "",
    Array.isArray(settingSources) ? [...settingSources].sort() : null,
    // Plugins contribute slash commands, so two probes that would load
    // different plugin sets must not collapse onto one in-flight result.
    args.runtimeOptions?.claudePluginMode ?? "claude-config",
    Object.keys(pluginOverrides)
      .sort()
      .map((id) => [id, pluginOverrides[id]]),
  ]);
}

export async function getClaudeCommandCatalog(args: {
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<ClaudeCommandCatalogResult> {
  const key = toClaudeCommandCatalogKey(args);
  const inFlight = claudeCommandCatalogInFlight.get(key);
  if (inFlight) {
    return inFlight;
  }
  const run = runClaudeCommandCatalogQuery(args).finally(() => {
    claudeCommandCatalogInFlight.delete(key);
  });
  claudeCommandCatalogInFlight.set(key, run);
  return run;
}

async function runClaudeCommandCatalogQuery(args: {
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<ClaudeCommandCatalogResult> {
  let stream: Query | null = null;
  try {
    const runtimeCwd =
      args.cwd && path.isAbsolute(args.cwd) ? args.cwd : process.cwd();
    const mod = await getPrewarmedSdkModule();
    const queryFn = (
      mod as { query?: typeof import("@anthropic-ai/claude-agent-sdk").query }
    ).query;

    if (!queryFn) {
      return {
        ok: false,
        supported: false,
        commands: [],
        detail:
          "Claude runtime failure: query() is unavailable from SDK import.",
      };
    }

    const claudeExecutablePath = resolveClaudeRuntimeExecutablePath({
      runtimeOptions: args.runtimeOptions,
    });
    const { mcpServers } = await resolveClaudeMcpServersForQuery({
      cwd: runtimeCwd,
      claudeExecutablePath,
      runtimeOptions: args.runtimeOptions,
    });
    const enabledPlugins = await resolveClaudeEnabledPluginsForQuery({
      cwd: runtimeCwd,
      claudeExecutablePath,
      runtimeOptions: args.runtimeOptions,
    });

    stream = queryFn({
      prompt: "",
      options: buildClaudeQueryOptions({
        cwd: runtimeCwd,
        claudeExecutablePath,
        runtimeOptions: args.runtimeOptions,
        systemPrompt: args.runtimeOptions?.claudeSystemPrompt,
        promptSuggestions: false,
        mcpServers,
        ...(enabledPlugins ? { enabledPlugins } : {}),
      }),
    }) as Query;

    // Timed out here rather than in the caller so the `finally` below still
    // runs and closes the subprocess. A caller-side `Promise.race` left the
    // abandoned `claude` process alive, still holding MCP connector sessions.
    let timeoutHandle: NodeJS.Timeout | undefined;
    const commands = await Promise.race([
      stream.supportedCommands(),
      new Promise<null>((resolve) => {
        timeoutHandle = setTimeout(
          () => resolve(null),
          CLAUDE_COMMAND_CATALOG_TIMEOUT_MS,
        );
      }),
    ]).finally(() => {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    });

    if (!commands) {
      return {
        ok: false,
        supported: false,
        commands: [],
        detail: "Timed out loading the Claude command catalog.",
      };
    }

    return {
      ok: true,
      supported: true,
      commands: commands.map(toProviderSlashCommand),
      detail:
        commands.length > 0
          ? `Loaded ${commands.length} Claude native command${commands.length === 1 ? "" : "s"} for ${runtimeCwd}.`
          : `Claude reported no native slash commands for ${runtimeCwd}.`,
    };
  } catch (error) {
    return {
      ok: false,
      supported: false,
      commands: [],
      detail: `Claude command catalog unavailable: ${toText(error)}`,
    };
  } finally {
    stream?.close();
  }
}

export async function getClaudeContextUsage(args: {
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<ClaudeContextUsageResponse> {
  let stream: Query | null = null;
  try {
    const runtimeCwd =
      args.cwd && path.isAbsolute(args.cwd) ? args.cwd : process.cwd();
    const mod = await getPrewarmedSdkModule();
    const queryFn = (
      mod as { query?: typeof import("@anthropic-ai/claude-agent-sdk").query }
    ).query;

    if (!queryFn) {
      return {
        ok: false,
        detail:
          "Claude runtime failure: query() is unavailable from SDK import.",
      };
    }

    const claudeExecutablePath = resolveClaudeRuntimeExecutablePath({
      runtimeOptions: args.runtimeOptions,
    });
    const { mcpServers } = await resolveClaudeMcpServersForQuery({
      cwd: runtimeCwd,
      claudeExecutablePath,
      runtimeOptions: args.runtimeOptions,
    });
    const enabledPlugins = await resolveClaudeEnabledPluginsForQuery({
      cwd: runtimeCwd,
      claudeExecutablePath,
      runtimeOptions: args.runtimeOptions,
    });
    stream = queryFn({
      prompt: "",
      options: buildClaudeQueryOptions({
        cwd: runtimeCwd,
        claudeExecutablePath,
        runtimeOptions: args.runtimeOptions,
        systemPrompt: args.runtimeOptions?.claudeSystemPrompt,
        promptSuggestions: false,
        mcpServers,
        ...(enabledPlugins ? { enabledPlugins } : {}),
      }),
    }) as Query;

    const usage = await stream.getContextUsage();
    return {
      ok: true,
      detail: `Loaded Claude context usage for ${runtimeCwd}.`,
      usage: toClaudeContextUsageSnapshot(usage),
    };
  } catch (error) {
    return {
      ok: false,
      detail: `Claude context usage unavailable: ${toText(error)}`,
    };
  } finally {
    stream?.close();
  }
}

export async function rewindClaudeFiles(args: {
  sessionId: string;
  userMessageId: string;
  dryRun: boolean;
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<ClaudeFileRewindResponse> {
  let stream: Query | null = null;
  try {
    const runtimeCwd =
      args.cwd && path.isAbsolute(args.cwd) ? args.cwd : process.cwd();
    const mod = await getPrewarmedSdkModule();
    const queryFn = (
      mod as { query?: typeof import("@anthropic-ai/claude-agent-sdk").query }
    ).query;
    if (!queryFn) {
      return {
        ok: false,
        canRewind: false,
        detail: "Claude SDK query() is unavailable.",
      };
    }
    const claudeExecutablePath = resolveClaudeRuntimeExecutablePath({
      runtimeOptions: args.runtimeOptions,
    });
    stream = queryFn({
      prompt: "",
      options: buildClaudeQueryOptions({
        cwd: runtimeCwd,
        claudeExecutablePath,
        runtimeOptions: {
          ...args.runtimeOptions,
          claudeEnableFileCheckpointing: true,
        },
        resume: args.sessionId,
        promptSuggestions: false,
      }),
    }) as Query;
    const result = await stream.rewindFiles(args.userMessageId, {
      dryRun: args.dryRun,
    });
    return {
      ok: true,
      canRewind: result.canRewind,
      detail:
        result.error ??
        (args.dryRun
          ? "Loaded the Claude file rewind preview."
          : "Rewound files to the selected Claude message."),
      ...(result.filesChanged ? { filesChanged: result.filesChanged } : {}),
      ...(result.insertions != null ? { insertions: result.insertions } : {}),
      ...(result.deletions != null ? { deletions: result.deletions } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      canRewind: false,
      detail: `Claude file rewind failed: ${toText(error)}`,
    };
  } finally {
    stream?.close();
  }
}

/**
 * Lists the Claude plugins installed through the CLI for a workspace, together
 * with the effective enable decision after Stave's plugin mode and overrides.
 * Backs the plugin list in Settings so any install method — marketplace or
 * local directory — is visible and switchable from Stave.
 */
export async function listClaudeInstalledPlugins(args: {
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<ClaudeInstalledPluginsResponse> {
  const runtimeCwd =
    args.cwd && path.isAbsolute(args.cwd) ? args.cwd : process.cwd();
  try {
    const claudeExecutablePath = resolveClaudeRuntimeExecutablePath({
      runtimeOptions: args.runtimeOptions,
    });
    const claudeConfigDir = buildClaudeEnv({
      executablePath: claudeExecutablePath,
      cwd: runtimeCwd,
    }).CLAUDE_CONFIG_DIR;
    const inventory = await resolveClaudeInstalledPlugins({
      cwd: runtimeCwd,
      claudeConfigDir,
    });
    const enablement = resolveClaudePluginEnablement({
      plugins: inventory.plugins,
      mode: args.runtimeOptions?.claudePluginMode ?? "claude-config",
      ...(args.runtimeOptions?.claudePluginOverrides
        ? { overrides: args.runtimeOptions.claudePluginOverrides }
        : {}),
    });
    return {
      ok: true,
      detail: `Found ${inventory.plugins.length} installed Claude plugin(s) for ${runtimeCwd}.`,
      configDir: inventory.configDir,
      plugins: inventory.plugins.map((plugin) => ({
        ...plugin,
        enabled: enablement[plugin.id] === true,
      })),
    };
  } catch (error) {
    return {
      ok: false,
      detail: `Claude plugin discovery failed: ${toText(error)}`,
      plugins: [],
    };
  }
}

export async function reloadClaudePlugins(args: {
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<ClaudePluginReloadResponse> {
  let stream: Query | null = null;
  try {
    const runtimeCwd =
      args.cwd && path.isAbsolute(args.cwd) ? args.cwd : process.cwd();
    const mod = await getPrewarmedSdkModule();
    const queryFn = (
      mod as { query?: typeof import("@anthropic-ai/claude-agent-sdk").query }
    ).query;

    if (!queryFn) {
      return {
        ok: false,
        detail:
          "Claude runtime failure: query() is unavailable from SDK import.",
      };
    }

    const claudeExecutablePath = resolveClaudeRuntimeExecutablePath({
      runtimeOptions: args.runtimeOptions,
    });
    const { mcpServers } = await resolveClaudeMcpServersForQuery({
      cwd: runtimeCwd,
      claudeExecutablePath,
      runtimeOptions: args.runtimeOptions,
    });
    const enabledPlugins = await resolveClaudeEnabledPluginsForQuery({
      cwd: runtimeCwd,
      claudeExecutablePath,
      runtimeOptions: args.runtimeOptions,
    });
    stream = queryFn({
      prompt: "",
      options: buildClaudeQueryOptions({
        cwd: runtimeCwd,
        claudeExecutablePath,
        runtimeOptions: args.runtimeOptions,
        systemPrompt: args.runtimeOptions?.claudeSystemPrompt,
        promptSuggestions: false,
        mcpServers,
        ...(enabledPlugins ? { enabledPlugins } : {}),
      }),
    }) as Query;

    const reload = await stream.reloadPlugins();
    return {
      ok: true,
      detail: `Reloaded Claude plugins for ${runtimeCwd}.`,
      reload: toClaudePluginReloadSnapshot(reload),
    };
  } catch (error) {
    return {
      ok: false,
      detail: `Claude plugin reload failed: ${toText(error)}`,
    };
  } finally {
    stream?.close();
  }
}

export function cleanupClaudeTask(taskId: string) {
  for (const map of [sessionIdByTask, sessionMcpScopeByTask, activeRunByTask]) {
    for (const key of map.keys()) if (providerAccountKeyMatchesTask(key, taskId)) map.delete(key);
  }
}

function resolveSessionId(args: {
  taskId?: string;
  fallbackSessionId?: string;
}) {
  const taskKey = providerAccountKey("claude-code", args.taskId ?? "default");
  return sessionIdByTask.get(taskKey) ?? args.fallbackSessionId?.trim();
}

function rememberSessionId(args: {
  taskId?: string;
  sessionId?: string;
  mcpScopeKey?: string;
}) {
  const nextSessionId = args.sessionId?.trim();
  if (!nextSessionId) {
    return;
  }
  const taskKey = providerAccountKey("claude-code", args.taskId ?? "default");
  sessionIdByTask.set(taskKey, nextSessionId);
  if (args.mcpScopeKey) {
    sessionMcpScopeByTask.set(taskKey, args.mcpScopeKey);
  }
}

/**
 * A controllable async-iterable used as the `prompt` for a Claude turn so we can
 * push additional `SDKUserMessage`s into a live turn (mid-turn steering).
 *
 * The Claude Agent SDK only permits streaming input (`streamInput()` / pushing
 * more user messages into the same turn) when `query()` is invoked with an
 * `AsyncIterable` prompt from the start — a plain string prompt cannot be
 * upgraded mid-turn. We therefore always wrap the turn's initial prompt in this
 * queue and keep it open for the turn's lifetime.
 */
class SteerableUserMessageQueue implements AsyncIterable<SDKUserMessage> {
  private buffer: SDKUserMessage[] = [];
  private waiters: Array<(r: IteratorResult<SDKUserMessage>) => void> = [];
  private closed = false;

  push(message: SDKUserMessage): boolean {
    if (this.closed) {
      return false;
    }
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter({ value: message, done: false });
    } else {
      this.buffer.push(message);
    }
    return true;
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    while (this.waiters.length > 0) {
      this.waiters.shift()?.({
        value: undefined as unknown as SDKUserMessage,
        done: true,
      });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: (): Promise<IteratorResult<SDKUserMessage>> => {
        if (this.buffer.length > 0) {
          return Promise.resolve({ value: this.buffer.shift()!, done: false });
        }
        if (this.closed) {
          return Promise.resolve({
            value: undefined as unknown as SDKUserMessage,
            done: true,
          });
        }
        return new Promise((resolve) => this.waiters.push(resolve));
      },
    };
  }
}

/**
 * How long a turn waits for MCP servers to leave `pending` before giving up.
 *
 * Remote connectors (Figma, Slack, …) handshake asynchronously after the CLI
 * reports `system:init`. Without this gate the model's first response is
 * generated from a tool list that does not yet contain those connectors, so it
 * reports them as disconnected — then a retry, hitting the same servers a
 * moment later, reports them as connected.
 */
const CLAUDE_MCP_READINESS_TIMEOUT_MS = (() => {
  const raw = Number.parseInt(
    process.env.STAVE_CLAUDE_MCP_READINESS_TIMEOUT_MS ?? "",
    10,
  );
  // 0 is a legitimate value: it disables the gate.
  return Number.isFinite(raw) && raw >= 0 ? raw : 8_000;
})();
const CLAUDE_MCP_READINESS_POLL_MS = 200;

export interface ClaudeMcpReadinessResult {
  /** Servers still handshaking when the wait ended. */
  pending: string[];
  /** Servers that reached a terminal state without becoming usable. */
  unavailable: Array<{ name: string; status: string; error?: string }>;
  missingExpectedServer?: string;
  waitedMs: number;
  timedOut: boolean;
}

export { summarizeClaudeMcpReadiness } from "./claude-mcp-readiness-summary";

const CLAUDE_MCP_READINESS_NOTICE_NAME_LIMIT = 5;

function formatClaudeMcpReadinessNames(names: readonly string[]) {
  const shown = names.slice(0, CLAUDE_MCP_READINESS_NOTICE_NAME_LIMIT);
  const hidden = names.length - shown.length;
  return hidden > 0
    ? `${shown.join(", ")} (+${hidden} more)`
    : shown.join(", ");
}

/**
 * Describes only what went wrong *on this turn*.
 *
 * `needs-auth` is deliberately excluded: it is a standing configuration state —
 * an account can easily carry dozens of unauthorized connectors — so including
 * it would attach a long, identical notice to every single turn. That state
 * belongs in the MCP settings pane, which reports it per connector.
 */
export function buildClaudeMcpReadinessNotice(
  readiness: ClaudeMcpReadinessResult,
): string | undefined {
  const parts: string[] = [];
  if (readiness.missingExpectedServer) parts.push(`not discovered: ${JSON.stringify(readiness.missingExpectedServer)}`);
  if (readiness.timedOut && readiness.pending.length > 0) {
    parts.push(
      `still connecting after ${Math.round(readiness.waitedMs / 1000)}s: ${formatClaudeMcpReadinessNames(readiness.pending)}`,
    );
  }
  const failed = readiness.unavailable.filter(
    (server) => server.status === "failed",
  );
  if (failed.length > 0) {
    const error = failed.find((server) => server.error)?.error;
    parts.push(
      `failed to connect: ${formatClaudeMcpReadinessNames(failed.map((server) => server.name))}${error ? ` (${error})` : ""}`,
    );
  }
  if (parts.length === 0) {
    return undefined;
  }
  return `MCP connectors unavailable for this turn — ${parts.join("; ")}. Tools from these servers are missing, so treat them as unavailable rather than reporting them as working.`;
}

/**
 * Blocks until no MCP server is `pending`, so the turn's prompt is only sent
 * once the tool list the model sees is complete.
 *
 * Returns `null` when readiness could not be determined (old CLI without the
 * control request, or a transport error) — callers then proceed unguarded
 * rather than stalling the turn.
 */
export async function waitForClaudeMcpReadiness(args: {
  stream: Pick<Query, "mcpServerStatus">;
  timeoutMs: number;
  expectedServer?: string;
  signal?: AbortSignal;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /**
   * Resolves `null` once a single probe has outlived the remaining budget.
   * Separate from `sleep` so tests can drive polling on a fake clock without
   * that fake clock also winning every probe race.
   */
  probeDeadline?: (ms: number) => Promise<null>;
}): Promise<ClaudeMcpReadinessResult | null> {
  if (typeof args.stream.mcpServerStatus !== "function") {
    return null;
  }
  const now = args.now ?? (() => Date.now());
  const sleep =
    args.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const probeDeadline =
    args.probeDeadline ??
    ((ms: number) =>
      new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)));
  const startedAt = now();
  const deadline = startedAt + args.timeoutMs;
  const discoveryDeadline = startedAt + CLAUDE_MCP_DISCOVERY_GRACE_MS;
  const expectedName = args.expectedServer && normalizeMcpName(args.expectedServer);

  let summary: Pick<
    ClaudeMcpReadinessResult,
    "pending" | "unavailable" | "missingExpectedServer"
  > | null = null;
  for (;;) {
    if (args.signal?.aborted) {
      break;
    }
    let servers: McpServerStatus[] | null;
    try {
      // The probe is raced against the remaining budget, not just checked after
      // it resolves: a control channel that accepts the request and never
      // answers would otherwise hold the turn open forever.
      servers = await Promise.race([
        args.stream.mcpServerStatus(),
        probeDeadline(Math.max(0, deadline - now())),
      ]);
    } catch (error) {
      console.warn("[claude-sdk-runtime] MCP readiness probe failed", {
        detail: toText(error),
      });
      return summary
        ? { ...summary, waitedMs: now() - startedAt, timedOut: false }
        : null;
    }
    if (!servers) {
      break;
    }
    // A settled snapshot of unrelated servers can precede remote discovery.
    const target = expectedName ? servers.find((server) => normalizeMcpName(server.name) === expectedName) : undefined;
    const missing = Boolean(expectedName && !target);
    summary = missing ? { ...summarizeClaudeMcpReadiness(servers), missingExpectedServer: args.expectedServer } : observeClaudeMcpReadiness(servers);
    if (expectedName ? target && target.status !== "pending" : summary.pending.length === 0) {
      return { ...summary, waitedMs: now() - startedAt, timedOut: false };
    }
    const remaining = deadline - now();
    if (remaining <= 0) {
      break;
    }
    const discoveryRemaining = missing ? discoveryDeadline - now() : remaining;
    if (missing && discoveryRemaining <= 0) return { ...summary, waitedMs: now() - startedAt, timedOut: false };
    await sleep(Math.min(CLAUDE_MCP_READINESS_POLL_MS, remaining, discoveryRemaining));
  }

  return summary
    ? { ...summary, waitedMs: now() - startedAt, timedOut: true }
    : null;
}

function isClaudeInitialStartupMessage(message: SDKMessage) {
  return (
    message.type === "system" &&
    (message as SDKSystemMessage).subtype === "init"
  );
}

/**
 * A streaming-input query can finish after SDK initialization but before it
 * consumes the first queued user message. That startup-only close is safe to
 * retry because the model has not produced output or invoked a tool yet.
 */
export async function* recoverClaudeStreamBeforeInitialTurnWork(args: {
  initialStream: AsyncIterable<SDKMessage>;
  createRecoveryStream: () => AsyncIterable<SDKMessage>;
  isAbortRequested: () => boolean;
  onRecovery?: () => void;
}): AsyncGenerator<SDKMessage> {
  let startupOnly = true;
  for await (const message of args.initialStream) {
    if (!isClaudeInitialStartupMessage(message)) {
      startupOnly = false;
    }
    yield message;
  }

  if (!startupOnly || args.isAbortRequested()) {
    return;
  }

  args.onRecovery?.();
  for await (const message of args.createRecoveryStream()) {
    yield message;
  }
}

type ClaudeMcpAuthenticateResult = {
  authUrl?: unknown;
  authorizationUrl?: unknown;
  requiresUserAction?: unknown;
  callbackExpected?: unknown;
};

export function resolveClaudeMcpOauthLoginResult(response: unknown) {
  if (!response || typeof response !== "object" || Array.isArray(response)) {
    return {
      requiresUserAction: false,
      callbackExpected: false,
    };
  }
  const record = response as Record<string, unknown>;
  const authorizationUrl =
    typeof record.authUrl === "string" && record.authUrl.trim()
      ? record.authUrl.trim()
      : typeof record.authorizationUrl === "string" &&
          record.authorizationUrl.trim()
        ? record.authorizationUrl.trim()
        : undefined;

  return {
    ...(authorizationUrl ? { authorizationUrl } : {}),
    requiresUserAction: record.requiresUserAction === true,
    callbackExpected: record.callbackExpected === true,
  };
}

// The SDK runtime exposes this control method even though its public Query
// declaration currently omits it. Keep the narrow compatibility adapter here.
type ClaudeMcpControlQuery = Query & {
  mcpAuthenticate: (
    serverName: string,
    redirectUri?: string,
  ) => Promise<ClaudeMcpAuthenticateResult>;
};

type ActiveClaudeMcpOauthFlow = {
  key: string;
  scopeKey: string;
  serverName: string;
  stream: ClaudeMcpControlQuery;
  input: SteerableUserMessageQueue;
  cancelled: boolean;
};

const CLAUDE_MCP_OAUTH_DEFAULT_TIMEOUT_SECS = 10 * 60;
const CLAUDE_MCP_OAUTH_POLL_INTERVAL_MS = 1_500;
const activeClaudeMcpOauthFlowByKey = new Map<
  string,
  ActiveClaudeMcpOauthFlow
>();

async function createClaudeMcpControlQuery(args: {
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  prompt: AsyncIterable<SDKUserMessage>;
  /** Re-read MCP-referenced shell variables before the CLI process starts. */
  refreshLoginShellEnv?: boolean;
  abortController?: AbortController;
}) {
  const runtimeCwd =
    args.cwd && path.isAbsolute(args.cwd) ? args.cwd : process.cwd();
  const mod = await getPrewarmedSdkModule();
  const queryFn = (
    mod as { query?: typeof import("@anthropic-ai/claude-agent-sdk").query }
  ).query;

  if (!queryFn) {
    throw new Error("query() is unavailable from the Claude SDK import.");
  }

  const claudeExecutablePath = resolveClaudeRuntimeExecutablePath({
    runtimeOptions: args.runtimeOptions,
  });
  const { mcpServers } = await resolveClaudeMcpServersForQuery({
    cwd: runtimeCwd,
    claudeExecutablePath,
    runtimeOptions: args.runtimeOptions,
  });
  const enabledPlugins = await resolveClaudeEnabledPluginsForQuery({
    cwd: runtimeCwd,
    claudeExecutablePath,
    runtimeOptions: args.runtimeOptions,
  });
  if (args.refreshLoginShellEnv) {
    await refreshMcpLoginShellEnv({
      provider: "claude",
      executablePath: claudeExecutablePath,
      cwd: runtimeCwd,
      accountProfileId: args.runtimeOptions?.claudeAccountProfileId,
      enabledPlugins: resolveClaudePluginLoadDecision({ enabledPlugins, mode: args.runtimeOptions?.claudePluginMode }),
    });
  }
  const stream = queryFn({
    prompt: args.prompt,
    options: { ...buildClaudeQueryOptions({
      cwd: runtimeCwd,
      claudeExecutablePath,
      runtimeOptions: args.runtimeOptions,
      systemPrompt: args.runtimeOptions?.claudeSystemPrompt,
      promptSuggestions: false,
      mcpServers,
      ...(enabledPlugins ? { enabledPlugins } : {}),
    }), ...(args.abortController ? { abortController: args.abortController, persistSession: false } : {}) },
  }) as ClaudeMcpControlQuery;

  return {
    runtimeCwd,
    scopeKey: providerAccountKey("claude-code", `${claudeExecutablePath}\u0000${runtimeCwd}`),
    stream,
  };
}

function closeClaudeMcpOauthFlow(flow: ActiveClaudeMcpOauthFlow) {
  flow.cancelled = true;
  flow.input.close();
  flow.stream.close();
  if (activeClaudeMcpOauthFlowByKey.get(flow.key) === flow) {
    activeClaudeMcpOauthFlowByKey.delete(flow.key);
  }
}

function waitForClaudeMcpOauthPoll() {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, CLAUDE_MCP_OAUTH_POLL_INTERVAL_MS);
  });
}

async function monitorClaudeMcpOauthFlow(args: {
  flow: ActiveClaudeMcpOauthFlow;
  timeoutSecs: number;
}) {
  const expiresAt = Date.now() + args.timeoutSecs * 1_000;
  try {
    while (!args.flow.cancelled && Date.now() < expiresAt) {
      await waitForClaudeMcpOauthPoll();
      if (args.flow.cancelled) {
        return;
      }

      const statuses = await args.flow.stream.mcpServerStatus();
      const target = statuses.find(
        (status) => status.name === args.flow.serverName,
      );
      if (!target) {
        continue;
      }
      toClaudeMcpServerStatusSnapshot(target, {
        scopeKey: args.flow.scopeKey,
        checkedAt: Date.now(),
      });
      if (target.status === "connected") {
        closeClaudeMcpOauthFlow(args.flow);
        return;
      }
      if (target.status === "failed") {
        closeClaudeMcpOauthFlow(args.flow);
        return;
      }
    }

    if (!args.flow.cancelled) {
      rememberClaudeMcpError({
        scopeKey: args.flow.scopeKey,
        serverName: args.flow.serverName,
        error:
          "OAuth login timed out before Claude reported a connected MCP server.",
      });
      closeClaudeMcpOauthFlow(args.flow);
    }
  } catch (error) {
    if (!args.flow.cancelled) {
      rememberClaudeMcpError({
        scopeKey: args.flow.scopeKey,
        serverName: args.flow.serverName,
        error: `OAuth status check failed: ${sanitizeMcpDiagnosticText(toText(error))}`,
      });
      closeClaudeMcpOauthFlow(args.flow);
    }
  }
}

export async function getClaudeMcpStatus(args: {
  cwd?: string;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  waitForConnections?: boolean;
}): Promise<ClaudeMcpStatusResponse> {
  let checkedAt = Date.now();
  let stream: ClaudeMcpControlQuery | null = null;
  const input = new SteerableUserMessageQueue();
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), 15_000);
  try {
    const control = await createClaudeMcpControlQuery({
      cwd: args.cwd,
      runtimeOptions: args.runtimeOptions,
      prompt: input,
      abortController,
      // Settings' MCP refresh is how a user re-reads a token just exported in
      // the shell profile; later turns spawn with the same refreshed values.
      refreshLoginShellEnv: true,
    });
    stream = control.stream;
    const statuses = args.waitForConnections
      ? await readSettledClaudeMcpStatus(() => control.stream.mcpServerStatus(), abortController.signal)
      : await stream.mcpServerStatus();
    checkedAt = Date.now();
    return {
      ok: true,
      detail:
        statuses.length > 0
          ? `Loaded ${statuses.length} Claude MCP server status${statuses.length === 1 ? "" : "es"} for ${control.runtimeCwd}.`
          : `No Claude MCP servers are configured for ${control.runtimeCwd}.`,
      servers: statuses.map((status) =>
        toClaudeMcpServerStatusSnapshot(status, {
          scopeKey: control.scopeKey,
          checkedAt,
        }),
      ),
      checkedAt,
    };
  } catch (error) {
    return {
      ok: false,
      detail: `Claude MCP status unavailable: ${sanitizeMcpDiagnosticText(toText(error))}`,
      servers: [],
      checkedAt,
    };
  } finally {
    clearTimeout(timeout);
    input.close();
    stream?.close();
  }
}

export async function startClaudeMcpOauthLogin(args: {
  name: string;
  cwd?: string;
  timeoutSecs?: number;
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}): Promise<ClaudeMcpOauthLoginResponse> {
  const serverName = args.name.trim();
  if (!serverName) {
    return {
      ok: false,
      detail: "Claude MCP OAuth login requires a server name.",
    };
  }

  const input = new SteerableUserMessageQueue();
  let stream: ClaudeMcpControlQuery | null = null;
  try {
    const control = await createClaudeMcpControlQuery({
      cwd: args.cwd,
      runtimeOptions: args.runtimeOptions,
      prompt: input,
    });
    stream = control.stream;
    const flowKey = `${control.scopeKey}\u0000${serverName}`;
    const existingFlow = activeClaudeMcpOauthFlowByKey.get(flowKey);
    if (existingFlow) {
      closeClaudeMcpOauthFlow(existingFlow);
    }

    const response = resolveClaudeMcpOauthLoginResult(
      await stream.mcpAuthenticate(serverName),
    );
    const { authorizationUrl, requiresUserAction, callbackExpected } = response;

    if ((requiresUserAction || callbackExpected) && !authorizationUrl) {
      return {
        ok: false,
        detail:
          `Claude MCP OAuth login for ${serverName} requires browser action, ` +
          "but the SDK did not return an authorization URL.",
        requiresUserAction,
        callbackExpected,
      };
    }

    if (authorizationUrl || requiresUserAction || callbackExpected) {
      const flow: ActiveClaudeMcpOauthFlow = {
        key: flowKey,
        scopeKey: control.scopeKey,
        serverName,
        stream,
        input,
        cancelled: false,
      };
      activeClaudeMcpOauthFlowByKey.set(flowKey, flow);
      stream = null;
      void monitorClaudeMcpOauthFlow({
        flow,
        timeoutSecs: args.timeoutSecs ?? CLAUDE_MCP_OAUTH_DEFAULT_TIMEOUT_SECS,
      });
    }

    return {
      ok: true,
      detail: authorizationUrl
        ? `Started Claude MCP OAuth login for ${serverName}.`
        : `Claude MCP server ${serverName} did not require browser authorization.`,
      ...(authorizationUrl ? { authorizationUrl } : {}),
      requiresUserAction,
      callbackExpected,
    };
  } catch (error) {
    return {
      ok: false,
      detail: `Claude MCP OAuth login failed: ${sanitizeMcpDiagnosticText(toText(error))}`,
    };
  } finally {
    if (stream) {
      input.close();
      stream.close();
    }
  }
}

export function cleanupClaudeMcpOauthFlows() {
  for (const flow of activeClaudeMcpOauthFlowByKey.values()) {
    closeClaudeMcpOauthFlow(flow);
  }
  activeClaudeMcpOauthFlowByKey.clear();
  claudeMcpRecentErrorByServer.clear();
}

/**
 * Build a minimal `SDKUserMessage` carrying plain text. `priority` and
 * `shouldQuery` are deliberately omitted — they are undocumented and leaving
 * them unset defaults to normal processing (query the model), which is exactly
 * what we want for a steered follow-up.
 */
function buildClaudeSDKUserMessage(args: {
  text: string;
  nativeImageBlocks?: ClaudeNativeImageBlock[];
}): SDKUserMessage {
  return {
    type: "user",
    message: {
      role: "user",
      content: buildClaudeNativeUserContent({
        text: args.text,
        blocks: args.nativeImageBlocks,
      }),
    },
    parent_tool_use_id: null,
  };
}

export async function streamClaudeWithSdk(
  args: StreamTurnArgs & {
    onEvent?: (event: BridgeEvent) => void;
    registerAbort?: (aborter: () => void) => void;
    registerApprovalResponder?: (
      responder: (args: {
        requestId: string;
        approved: boolean;
      }) => ProviderResponderResult,
    ) => void;
    registerUserInputResponder?: (
      responder: (args: {
        requestId: string;
        answers?: Record<string, string>;
        denied?: boolean;
      }) => ProviderResponderResult,
    ) => void;
    registerSteerResponder?: (responder: ProviderSteerResponder) => void;
  } & import("./types").ProviderPromptAcceptance,
): Promise<BridgeEvent[] | null> {
  const taskKey = providerAccountKey("claude-code", args.taskId ?? "default");
  const previousRun = activeRunByTask.get(taskKey) ?? Promise.resolve();
  let releaseCurrentRun!: () => void;
  const currentRun = new Promise<void>((resolve) => {
    releaseCurrentRun = resolve;
  });
  const chainedRun = previousRun.then(() => currentRun);
  activeRunByTask.set(taskKey, chainedRun);
  await previousRun;

  let selectedClaudePath = "";
  let diagnostics: ReturnType<typeof buildClaudeDiagnostics> | null = null;
  // Hoisted to outer scope so the finally block can clean up pending resolvers
  // and close the stream even when an exception is thrown mid-turn.
  const pendingApprovalResolvers = new Map<
    string,
    (approved: boolean) => void
  >();
  type ClaudeUserInputDecision = { answers?: Record<string, string>; denied?: boolean };
  const pendingUserInputResolvers = new Map<string, (response: ClaudeUserInputDecision) => void>();
  let awaitingQuestion = false;
  let backgroundTasks: ReturnType<typeof createClaudeBackgroundTaskObserver> | undefined;
  let hasResult = false;
  let claudeProcess: ChildProcess | undefined;
  const processExited = () => claudeProcess?.exitCode != null || claudeProcess?.signalCode != null;
  const transportExit = { type: "provider_activity", activity: { kind: "transport_exit" } } as const;
  // A delegated (managed) run's question keeps today's timeout: its controller, not the user, answers it.
  const runQuestionScope = args.managedTask ? undefined : args.agentRunStage;
  let stream: Query | null = null;
  let inputQueue: SteerableUserMessageQueue | null = null;
  try {
    const runtimeCwd =
      args.cwd && path.isAbsolute(args.cwd) ? args.cwd : process.cwd();
    const mod = await getPrewarmedSdkModule();
    const queryFn = (
      mod as { query?: typeof import("@anthropic-ai/claude-agent-sdk").query }
    ).query;

    if (!queryFn) {
      return [
        {
          type: "error",
          message:
            "Claude runtime failure: query() is unavailable from SDK import.",
          recoverable: false,
        },
        { type: "done", stop_reason: "runtime_failure" },
      ];
    }

    const claudeExecutablePath = resolveClaudeRuntimeExecutablePath({
      runtimeOptions: args.runtimeOptions,
    });
    selectedClaudePath = claudeExecutablePath;
    diagnostics = buildClaudeDiagnostics({
      executablePath: claudeExecutablePath,
      taskId: args.taskId,
      cwd: runtimeCwd,
    });
    const eventCollector = createBoundedBridgeEventCollector({
      maxBytes: CLAUDE_EVENT_RETAINED_BYTES_MAX,
      reserveTailBytes: CLAUDE_OVERFLOW_TAIL_BYTES,
    });
    const events = eventCollector.events;
    const toolTiming = createToolTimingRecorder(); // Observed tool start/end; every tool event passes through it.
    const diffTracker = await createTurnDiffTracker({ cwd: runtimeCwd });
    // The SDK awaits these in-process resolvers. Invoking one completes the
    // handoff synchronously, with no separate transport write to confirm.
    args.registerApprovalResponder?.(({ requestId, approved }) => {
      const resolver = pendingApprovalResolvers.get(requestId);
      if (!resolver) {
        return {
          ok: false,
          reason: "unknown-request",
          pendingRequestIds: Array.from(pendingApprovalResolvers.keys()),
        };
      }
      pendingApprovalResolvers.delete(requestId);
      resolver(approved);
      return { ok: true };
    });
    args.registerUserInputResponder?.(({ requestId, answers, denied }) => {
      const resolver = pendingUserInputResolvers.get(requestId);
      if (!resolver) {
        return {
          ok: false,
          reason: "unknown-request",
          pendingRequestIds: Array.from(pendingUserInputResolvers.keys()),
        };
      }
      pendingUserInputResolvers.delete(requestId);
      resolver({ answers, denied });
      return { ok: true };
    });

    // Only the config dir is read here; MCP env discovery needs the plugin decision below.
    const claudeRuntimeEnv = buildClaudeEnv({
      executablePath: claudeExecutablePath,
      cwd: runtimeCwd,
      mcpConfigPaths: [],
    });
    // A tool-less turn (`isToolsDisabledTurn`) is a secondary read-only turn too.
    const secondaryReadOnly = args.executionPolicy === "secondary-read-only" || isToolsDisabledTurn(args.runtimeOptions);
    const turnEnabledPlugins = await resolveClaudeEnabledPluginsForQuery({
      cwd: runtimeCwd,
      claudeExecutablePath,
      runtimeOptions: args.runtimeOptions,
      claudeConfigDir: claudeRuntimeEnv.CLAUDE_CONFIG_DIR,
      secondaryReadOnly,
    });
    // One decision for change tracking, the refresh, and the query env, which
    // `buildClaudeQueryOptions` derives from the same inputs.
    const turnPluginDecision = resolveClaudePluginLoadDecision({ enabledPlugins: turnEnabledPlugins, mode: args.runtimeOptions?.claudePluginMode, secondaryReadOnly });
    const claudeMcpConfigPaths = getClaudeMcpConfigPaths({
      cwd: runtimeCwd,
      claudeConfigDir: claudeRuntimeEnv.CLAUDE_CONFIG_DIR,
      enabledPlugins: turnPluginDecision,
    });
    // Secondary turns load no plugins; a scope of their own keeps that from reading as a config change.
    const claudeMcpScopeKey = `claude:${claudeRuntimeEnv.CLAUDE_CONFIG_DIR ?? "default"}:${runtimeCwd}${secondaryReadOnly ? ":secondary" : ""}`;
    const claudeMcpRefresh = await claudeMcpConfigRefreshTracker.check({
      scopeKey: claudeMcpScopeKey,
      paths: claudeMcpConfigPaths,
    });
    if (claudeMcpRefresh.changed) {
      // Claude resumes preserve the native session's MCP catalog. Begin fresh
      // sessions after configuration changes; Stave still provides transcript
      // context through the rendered provider prompt.
      for (const [taskKey, scopeKey] of sessionMcpScopeByTask) {
        if (scopeKey === claudeMcpScopeKey) {
          sessionIdByTask.delete(taskKey);
        }
      }
      freshClaudeSessionScopes.add(claudeMcpScopeKey);
      // The turn's CLI process reads the shell variables the new config names.
      await refreshMcpLoginShellEnv({
        provider: "claude",
        executablePath: claudeExecutablePath,
        cwd: runtimeCwd,
        enabledPlugins: turnPluginDecision,
      }).catch(() => []);
    }

    // Resolve bound-secret env for the primary user turn only. Secondary
    // read-only analysis turns never receive injected secrets.
    const boundSecretEnv =
      secondaryReadOnly ||
      !args.runtimeOptions?.boundSecretIds ||
      args.runtimeOptions.boundSecretIds.length === 0
        ? {}
        : await resolveBoundSecretEnv({
            ids: args.runtimeOptions.boundSecretIds,
          });
    // A fresh turn (an Agent run's account switch) resumes nothing, not even
    // this account's cached session; the new session replaces it.
    const existingSessionId = secondaryReadOnly || args.freshSession
      ? undefined
      : resolveSessionId({
          taskId: args.taskId,
          fallbackSessionId: freshClaudeSessionScopes.has(claudeMcpScopeKey)
            ? undefined
            : resolveProviderResumeSessionId({
                conversation: args.conversation,
                fallbackResumeId: args.runtimeOptions?.claudeResumeSessionId,
              }),
        });
    requireCompactResumeSession(
      args.conversation?.input.content ?? args.prompt, existingSessionId,
    );
    const providerBrowserRequested = shouldActivateProviderBrowser({
      prompt: args.prompt,
      secondaryReadOnly,
      unattendedAutomation: Boolean(args.unattendedAutomation),
      alwaysEnabled: args.runtimeOptions?.providerBrowserAlwaysOn === true,
      autoFallbackEnabled:
        args.runtimeOptions?.providerBrowserAutoFallback === true,
      autoArmEnabled: args.runtimeOptions?.providerBrowserAutoArm === true,
      autoFallbackDomains: parseProviderBrowserDomains(
        args.runtimeOptions?.providerBrowserAutoFallbackDomains,
      ),
    });
    const resolvedMcpServers = secondaryReadOnly
      ? { mcpServers: undefined, hasStaveLocalMcp: false, selection: undefined }
      : await resolveClaudeMcpServersForQuery({
          turnGrants: args.staveTurnGrants,
          cwd: runtimeCwd,
          claudeExecutablePath,
          runtimeOptions: args.runtimeOptions,
          claudeConfigDir: claudeRuntimeEnv.CLAUDE_CONFIG_DIR,
          includeSharedRegistry: true,
          browseServer: resolveBrowseClaudeServer({
            requested: providerBrowserRequested, backend: args.runtimeOptions?.providerBrowserBackend,
            createServer: (command, env): McpServerConfig => ({ type: "stdio", command, args: ["mcp"], env }),
          }),
          unattendedAutomationAuthorizationToken:
            args.unattendedAutomation?.authorizationToken,
        });
    const claudeSystemPrompt = buildClaudeSystemPrompt({
      cwd: runtimeCwd,
      baseSystemPrompt: args.runtimeOptions?.claudeSystemPrompt,
      responseStylePrompt: args.runtimeOptions?.responseStylePrompt,
      agentInstructions: args.runtimeOptions?.agentInstructions,
      delegationBrief: args.runtimeOptions?.delegationBrief,
      providerBrowserBackend: args.runtimeOptions?.providerBrowserBackend,
      // Gates the Lens block: its tools only exist when the Stave local MCP
      // is registered, so this must be resolved before the prompt is built.
      hasStaveLocalMcp: resolvedMcpServers.hasStaveLocalMcp,
      secondaryReadOnly,
    });
    const claudePermissionMode = resolveClaudePermissionMode({
      runtimeValue: args.runtimeOptions?.claudePermissionMode,
      envValue: process.env.STAVE_CLAUDE_PERMISSION_MODE?.trim(),
      fallback: "acceptEdits",
    });
    let activeSessionId: string | undefined;
    let reportedWriteLoss = false;
    // Observe effective modes without changing the requested permission policy.
    const claudeAutoModeNotice = createClaudeAutoModeNotice();
    const claudeQuestionCapabilities = createClaudeQuestionCapabilityTracker();
    const approvalDecisionTimeoutMs = resolveClaudeApprovalDecisionTimeoutMs({
      envValue: process.env.STAVE_CLAUDE_APPROVAL_TIMEOUT_MS,
    });
    let nextClaudeUserInputRequestOrdinal = 1;
    const createClaudeUserInputRequestId = (prefix: string) =>
      `${prefix}-${Date.now()}-${nextClaudeUserInputRequestOrdinal++}`;
    const filteredPromptConversation = args.conversation
      ? filterPromptRetrievedContext({
          conversation: args.conversation,
          excludedSourceIds: resolvedMcpServers.hasStaveLocalMcp
            ? []
            : [...STAVE_MCP_SCOPED_RETRIEVED_CONTEXT_SOURCE_IDS],
        })
      : args.conversation;
    const trackContextUsage = createClaudeContextUsageTracker();
    // Blocks that are rebuilt from live state every turn but usually come out
    // byte-identical are collapsed to a pointer once the session already has
    // them. Committed only after the prompt is accepted below.
    const retrievedContextDedup = dedupeRetrievedContextForSession({
      conversation: filteredPromptConversation,
      activeResumeSessionId: existingSessionId ?? null,
      taskId: args.taskId,
    });
    const promptConversation = retrievedContextDedup.conversation;
    const nativeImageCollection = collectNativeImageInputs({
      cwd: runtimeCwd,
      conversation: promptConversation,
    });
    const claudeNativeImages = await buildClaudeNativeImageBlocks({
      inputs: nativeImageCollection.inputs,
    });
    if (claudeNativeImages.failedLocalImageCount > 0) {
      console.warn(
        "[claude-sdk-runtime] Local image attachments were unavailable",
        {
          count: claudeNativeImages.failedLocalImageCount,
        },
      );
    }
    const { prompt: providerPrompt, historyReplay, workspaceRules } = buildClaudeTurnPrompt({
      secondaryReadOnly,
      providerId: args.providerId,
      prompt: args.prompt,
      conversation: promptConversation,
      activeResumeSessionId: existingSessionId ?? null,
      includeImageData: nativeImageCollection.unresolvedInlineImageCount > 0,
    });
    if (workspaceRules) claudeSystemPrompt.push(workspaceRules);
    // Recorded on this turn's usage; it reads the request, never changes it.
    const turnRequest = measureTurnRequest({ resumed: Boolean(existingSessionId), historyReplay });
    const activatedSkillSlugs = collectClaudeActivatedSkillSlugs({
      conversation: args.conversation,
    });
    const compactTracker = createClaudeCompactionTracker(providerPrompt);
    // Always run in streaming-input mode so a follow-up can be steered into the
    // live turn. The SDK requires an AsyncIterable prompt from the start for
    // this to be legal — a plain string prompt cannot be upgraded mid-turn.
    // The prompt is intentionally NOT pushed yet. The queue stays empty until
    // the MCP readiness gate below clears, so the CLI only receives the user
    // message once the tool list it will show the model is complete. The steer
    // responder is registered after that push for the same reason — a steer
    // arriving during the gate must not jump ahead of the primary message.
    inputQueue = new SteerableUserMessageQueue();
    let queryOptions: Options | null = null;
    const queryResult = queryFn({
      prompt: inputQueue,
      options: (queryOptions = withClaudeTurnGuardrails(buildClaudeQueryOptions({
        resourceOwner: args,
        onProcessSpawned: (child) => { claudeProcess = child; },
        cwd: runtimeCwd,
        claudeExecutablePath,
        runtimeOptions: args.runtimeOptions,
        permissionMode: claudePermissionMode,
        resume: existingSessionId,
        systemPrompt: claudeSystemPrompt,
        includePartialMessages: true,
        promptSuggestions: true,
        subagentsEligible: true,
        mcpServers: resolvedMcpServers.mcpServers,
        ...(turnEnabledPlugins ? { enabledPlugins: turnEnabledPlugins } : {}),
        secondaryReadOnly,
        providerBrowserRequested,
        providerBrowserAutoFallback:
          args.runtimeOptions?.providerBrowserAutoFallback === true,
        secretEnv: boundSecretEnv,
        onElicitation: async (request, options) => {
          const requestId =
            createClaudeUserInputRequestId("claude-elicitation");
          const elicitation = mapClaudeElicitationToUserInput(request);
          if (!elicitation) {
            return { action: "decline" };
          }

          if (
            shouldAutoAcceptClaudeElicitation({
              unattendedAutomation: Boolean(args.unattendedAutomation),
              elicitation,
            })
          ) {
            return elicitation.mode === "url"
              ? { action: "accept" }
              : { action: "accept", content: {} };
          }

          const userInputEvent: BridgeEvent = {
            type: "user_input",
            toolName: "mcp_elicitation",
            requestId,
            questions: elicitation.questions,
          };

          try {
            const response = await waitForClaudeToolDecision<ClaudeUserInputDecision>({
              signal: options.signal,
              register: (resolve) => {
                pendingUserInputResolvers.set(requestId, resolve);
                return () => {
                  pendingUserInputResolvers.delete(requestId);
                };
              },
              announce: () => {
                eventCollector.append(userInputEvent);
                args.onEvent?.(userInputEvent);
              },
              timeoutMs: approvalDecisionTimeoutMs,
            });
            if (response.denied) {
              return { action: "decline" };
            }
            if (elicitation.mode === "url") {
              return { action: "accept" };
            }
            const content = Object.fromEntries(
              elicitation.fields.flatMap((field) => {
                const rawValue = response.answers?.[field.key];
                if (typeof rawValue !== "string") {
                  return [];
                }
                const coerced = coerceClaudeElicitationAnswer({
                  rawValue,
                  field,
                });
                return coerced === undefined ? [] : [[field.key, coerced]];
              }),
            );
            return { action: "accept", content };
          } catch (error) {
            if (error instanceof ClaudeToolDecisionTimeoutError) {
              emitClaudeApprovalTimeoutBridgeEvent({
                eventCollector,
                onEvent: args.onEvent,
                kind: "user_input",
                toolName: "mcp_elicitation",
                requestId,
                timeoutMs: error.timeoutMs,
              });
              return { action: "decline" };
            }
            throw error;
          }
        },
        onUserDialog: async (request, options) => {
          const dialog = mapClaudeUserDialogToUserInput(request);
          if (!dialog) {
            return { behavior: "cancelled" };
          }
          const requestId =
            createClaudeUserInputRequestId("claude-user-dialog");
          const userInputEvent: BridgeEvent = {
            type: "user_input",
            toolName: request.dialogKind,
            requestId,
            questions: dialog.questions,
          };

          try {
            const response = await waitForClaudeToolDecision<ClaudeUserInputDecision>({
              signal: options.signal,
              register: (resolve) => {
                pendingUserInputResolvers.set(requestId, resolve);
                return () => {
                  pendingUserInputResolvers.delete(requestId);
                };
              },
              announce: () => {
                eventCollector.append(userInputEvent);
                args.onEvent?.(userInputEvent);
              },
              timeoutMs: approvalDecisionTimeoutMs,
            });
            if (response.denied) {
              return { behavior: "cancelled" };
            }
            const answer = response.answers?.[dialog.answerKey]?.trim() ?? "";
            return {
              behavior: "completed",
              result: {
                prompt: answer,
                text: answer,
                value: answer,
                answer,
              },
            };
          } catch (error) {
            if (error instanceof ClaudeToolDecisionTimeoutError) {
              emitClaudeApprovalTimeoutBridgeEvent({
                eventCollector,
                onEvent: args.onEvent,
                kind: "user_input",
                toolName: request.dialogKind,
                requestId,
                timeoutMs: error.timeoutMs,
              });
              return { behavior: "cancelled" };
            }
            throw error;
          }
        },
        canUseTool: async (toolName, input, options) => {
          const normalizedInput = normalizeClaudeToolInput(input);
          let requestId = options.toolUseID;
          // The approval record: a call decided here without asking anyone.
          const recordDecision = (decision: "allowed" | "denied", decider: ClaudeApprovalDecider) => {
            const event: BridgeEvent = buildClaudeApprovalDecisionEvent({ requestId, toolName, input: normalizedInput, decision, decider });
            eventCollector.append(event);
            args.onEvent?.(event);
          };
          // Hard guardrails (G1-G3) skip every automatic answer below and reach the user.
          const guardrail = resolveClaudeTurnGuardrail({ policy: args.turnPolicy, toolName, input: normalizedInput, cwd: runtimeCwd, decisionReason: options.decisionReason });
          const redirectedSkillSlug = shouldRedirectClaudePreloadedSkillToolUse(
            {
              toolName,
              input: normalizedInput,
              preloadedSkillSlugs: activatedSkillSlugs,
            },
          );
          if (redirectedSkillSlug) {
            return buildClaudeDenyPermissionResult({
              message: `Skill "${redirectedSkillSlug}" is already activated by Stave. Do not call the Skill tool for it; follow the [Activated Skills] instructions directly.`,
              context: "skill:activated-skill-redirect",
            });
          }

          if (
            args.executionPolicy === "secondary-read-only" &&
            shouldDenyClaudeToolInSecondaryReadOnly({
              toolName,
              input: normalizedInput,
            })
          ) {
            return buildClaudeDenyPermissionResult({
              message:
                "Secondary provider runs allow only local read-only inspection.",
              context: "approval:secondary-read-only",
            });
          }

          if (providerBrowserRequested && isClaudeChromeToolName(toolName)) {
            recordDecision("allowed", { source: "rule", reason: "provider-browser" });
            return buildClaudeApprovalPermissionResult({
              approved: true,
              normalizedInput,
              denialMessage: `The provider-native browser denied ${toolName}.`,
            });
          }

          // An Agent Run turn in native Auto trusts Claude's classifier: a call
          // it hands over is not waved through by Stave's blanket autonomy.
          // Trusted tools, repository reads and edits, and prompt-free Stave
          // tools still pass without asking.
          const handoff = resolveClaudeHandoffDecision({
            permissionMode: claudePermissionMode,
            toolName,
            input: normalizedInput,
            guardrail,
            turnPolicy: args.turnPolicy,
            matchedAskRule: options.matchedAskRule,
            agentRunStage: Boolean(args.agentRunStage),
            unattendedAutomation: Boolean(args.unattendedAutomation),
            trustedTools: args.runtimeOptions?.trustedTools,
            ...(claudePermissionMode === "auto"
              ? {
                  keepReadOnlyPrompt: shouldKeepClaudeReadOnlyPrompt({
                    toolName,
                    input: normalizedInput,
                    cwd: runtimeCwd,
                    homeDir: os.homedir(),
                    matchedAskRule: options.matchedAskRule,
                    defaultToNo: options.defaultToNo,
                    disallowedTools: queryOptions?.disallowedTools,
                    protectedCredentialFiles:
                      args.runtimeOptions?.claudeSandboxCredentialFiles,
                  }),
                }
              : {}),
          });

          if (handoff.action === "allow") {
            recordDecision("allowed", CLAUDE_HANDOFF_ALLOW_DECIDERS[handoff.source]);
            return buildClaudeApprovalPermissionResult({
              approved: true,
              normalizedInput,
              denialMessage: CLAUDE_HANDOFF_ALLOW_MESSAGES[handoff.source](toolName),
            });
          }

          if (handoff.action === "question") {
            const questionSessionId = claudeQuestionCapabilities.captureSupportedSession();
            requestId = runQuestionRequestId(runQuestionScope, requestId, args.turnId);
            const questions = parseClaudeQuestionList({
              input: normalizedInput,
            });
            if (questions.length === 0) {
              return buildClaudeDenyPermissionResult({
                message:
                  "AskUserQuestion was requested without any valid questions.",
                context: "user-input:invalid-questions",
              });
            }

            const userInputEvent: BridgeEvent = {
              type: "user_input",
              toolName,
              requestId,
              questions,
              // Same as the approval event below: `agentID` is set only when
              // the question came from inside a subagent, which is exactly
              // when the work graph needs it — the prompt lands on the worker
              // that asked instead of reading as the whole turn being stuck.
              ...(options.agentID ? { ownerAgentId: options.agentID } : {}),
            };

            try {
              const response = await waitForClaudeToolDecision<ClaudeUserInputDecision>({
                signal: options.signal,
                register: (resolve) => {
                  pendingUserInputResolvers.set(requestId, resolve);
                  return () => {
                    pendingUserInputResolvers.delete(requestId);
                  };
                },
                announce: () => {
                  eventCollector.append(userInputEvent);
                  args.onEvent?.(userInputEvent);
                },
                timeoutMs: approvalDecisionTimeoutMs,
              });
              return buildClaudeUserInputPermissionResult({
                normalizedInput,
                answers: response.answers,
                denied: response.denied,
                supportsUnanswered: !abortRequested
                  && claudeQuestionCapabilities.supportsSession(questionSessionId),
              });
            } catch (error) {
              if (error instanceof ClaudeToolDecisionTimeoutError) {
                if (runQuestionScope) {
                  const pending: BridgeEvent = { ...userInputEvent, delivery: "async" };
                  eventCollector.append(pending); args.onEvent?.(pending);
                  awaitingQuestion = true; abortRequested = true; inputQueue?.close(); stream?.close();
                  return buildClaudeDenyPermissionResult({ message: "The question is saved. Wait for the user's reply in the next turn.", context: "user-input:pending" });
                }
                emitClaudeApprovalTimeoutBridgeEvent({
                  eventCollector,
                  onEvent: args.onEvent,
                  kind: "user_input",
                  toolName,
                  requestId,
                  timeoutMs: error.timeoutMs,
                });
                return buildClaudeDenyPermissionResult({
                  message: `Stave did not receive an answer for ${toolName} within ${Math.round(error.timeoutMs / 1000)}s. Denied automatically.`,
                  context: "user-input:timeout",
                });
              }
              throw error;
            }
          }

          if (handoff.action === "deny") {
            recordDecision("denied", { source: "provider-auto", reason: "permission-mode" });
            return buildClaudeDenyPermissionResult({
              message: `Claude permission mode ${claudePermissionMode} denied ${toolName} without prompting.`,
              context: "approval:permission-mode-deny",
            });
          }

          const trustedApprovalInput = resolveTrustedApprovalInput({
            toolName,
            input: normalizedInput,
          });
          const autoModeNotice = claudePermissionMode === "auto" ? claudeAutoModeNotice.take() : null;
          if (autoModeNotice) {
            const noticeEvent: BridgeEvent = { type: "system", content: autoModeNotice };
            eventCollector.append(noticeEvent);
            args.onEvent?.(noticeEvent);
          }

          const approvalEvent: BridgeEvent = {
            type: "approval",
            toolName,
            requestId,
            description: summarizeClaudePermissionRequest({
              toolName,
              input: normalizedInput,
              title: options.title,
              displayName: options.displayName,
              description: options.description,
              decisionReason: options.decisionReason ?? (guardrail ? `Stave guardrail ${guardrail.id}: this ${guardrail.reason}.` : undefined),
              blockedPath: options.blockedPath,
            }),
            ...(trustedApprovalInput ? { input: trustedApprovalInput } : {}),
            ...resolveClaudeApprovalExtras({ toolName, trustedApprovalInput, guardrail, timeoutMs: approvalDecisionTimeoutMs }),
            // `agentID` is set only when the call came from inside a subagent,
            // which is exactly when the work graph needs it: it names the one
            // worker of the fan-out whose progress this prompt is holding up.
            ...(options.agentID ? { ownerAgentId: options.agentID } : {}),
          };

          try {
            const approved = await waitForClaudeToolDecision<boolean>({
              signal: options.signal,
              register: (resolve) => {
                pendingApprovalResolvers.set(requestId, resolve);
                return () => {
                  pendingApprovalResolvers.delete(requestId);
                };
              },
              announce: () => {
                eventCollector.append(approvalEvent);
                args.onEvent?.(approvalEvent);
              },
              timeoutMs: approvalDecisionTimeoutMs,
            });
            return buildClaudeApprovalPermissionResult({
              approved,
              normalizedInput,
              denialMessage: `User denied permission for ${toolName}.`,
            });
          } catch (error) {
            if (error instanceof ClaudeToolDecisionTimeoutError) {
              emitClaudeApprovalTimeoutBridgeEvent({
                eventCollector,
                onEvent: args.onEvent,
                kind: "approval",
                toolName,
                requestId,
                timeoutMs: error.timeoutMs,
              });
              recordDecision("denied", { source: "rule", reason: "timeout" });
              return buildClaudeDenyPermissionResult({
                message: `Stave did not receive an approval decision for ${toolName} within ${Math.round(error.timeoutMs / 1000)}s. Denied automatically.`,
                context: "approval:timeout",
              });
            }
            throw error;
          }
        },
      }), args.turnPolicy)),
    }) as Query;
    stream = queryResult;

    // Register abort handler using the official Query.close() method
    const gateAbort = new AbortController();
    let abortRequested = false;
    args.registerAbort?.(() => {
      abortRequested = true;
      gateAbort.abort();
      inputQueue?.close();
      stream?.close();
    });

    // MCP readiness gate. Remote connectors handshake asynchronously after the
    // CLI reports `system:init`, so sending the prompt immediately makes the
    // model answer from an incomplete tool list — the cause of "Figma/Slack are
    // disconnected" on one turn and "connected" on the retry. Holding the
    // prompt back costs nothing when every server is already up: the probe
    // returns on its first round trip.
    if (!secondaryReadOnly && CLAUDE_MCP_READINESS_TIMEOUT_MS > 0) {
      const readiness = await waitForClaudeMcpReadiness({
        stream: queryResult,
        timeoutMs: CLAUDE_MCP_READINESS_TIMEOUT_MS,
        expectedServer: args.runtimeOptions?.delegatedMcpServer,
        signal: gateAbort.signal,
      });
      // Surfaced as a turn event rather than folded into the prompt: the user
      // needs to know a capability is missing, and the model must not be told a
      // connector is fine when it is not.
      const notice = readiness
        ? buildClaudeMcpReadinessNotice(readiness)
        : undefined;
      if (readiness && notice) {
        console.warn("[claude-sdk-runtime] MCP connectors not ready", {
          pending: readiness.pending,
          unavailable: readiness.unavailable,
          waitedMs: readiness.waitedMs,
        });
        args.onEvent?.({ type: "system", content: notice });
      }
    }

    const initialPromptMessage = buildClaudeSDKUserMessage({
      text: providerPrompt,
      nativeImageBlocks: claudeNativeImages.blocks,
    });
    if (!gateAbort.signal.aborted) {
      const accepted = inputQueue.push(initialPromptMessage);
      if (!accepted && !abortRequested) {
        throw new Error(
          "Claude input queue closed before the initial prompt was accepted.",
        );
      }
      if (accepted && !isProviderNativeSlashCommandInput(providerPrompt)) {
        retrievedContextDedup.commit(); args.onPromptAccepted?.(); // The host records the subagent answers this prompt carries.
      }
    }
    args.registerSteerResponder?.(async ({ text }) => {
      if (
        !inputQueue ||
        !inputQueue.push(buildClaudeSDKUserMessage({ text }))
      ) {
        return {
          ok: false,
          reason: "turn-not-steerable",
          pendingRequestIds: [],
        };
      }
      return { ok: true };
    });

    // An SDK Query can report transport failure by throwing or ending. A
    // transport that never settles is bounded by the renderer's turn watchdog.
    let hasStreamedText = false;
    let hasStreamedThinking = false;
    const emittedToolUseIds = new Set<string>();
    let finalStopReason: string | undefined;
    let usageLimitResetsAt: string | undefined;
    const claudeDebugStream =
      args.runtimeOptions?.debug ?? process.env.STAVE_CLAUDE_DEBUG === "1";
    const subagentTracker = new SubagentProgressTracker();
    const trackModelResolution = createClaudeModelResolutionTracker(args.runtimeOptions?.model);
    const recoverableStream = recoverClaudeStreamBeforeInitialTurnWork({
      initialStream: queryResult,
      isAbortRequested: () => abortRequested,
      onRecovery: () => {
        console.warn(
          "[claude-sdk-runtime] Claude query closed before initial turn work; retrying with the prompt preloaded",
          { taskId: args.taskId },
        );
      },
      createRecoveryStream: () => {
        inputQueue?.close();
        queryResult.close();

        const recoveryInputQueue = new SteerableUserMessageQueue();
        if (!recoveryInputQueue.push(initialPromptMessage)) {
          throw new Error(
            "Claude recovery input queue closed before the initial prompt was accepted.",
          );
        }
        if (!queryOptions) {
          throw new Error(
            "Claude query options were unavailable for recovery.",
          );
        }
        inputQueue = recoveryInputQueue;
        const recoveryQuery = queryFn({
          prompt: recoveryInputQueue,
          options: queryOptions,
        }) as Query;
        stream = recoveryQuery;
        return recoveryQuery;
      },
    });

    const mcpAppViews = createClaudeMcpAppViewCapture({
      enabled: args.runtimeOptions?.mcpAppViews === true && !secondaryReadOnly,
      workspaceId: args.workspaceId ?? null, taskId: args.taskId ?? null, getQuery: () => stream,
      emit: (event) => { const stamped = toolTiming.stamp(event); eventCollector.append(stamped); args.onEvent?.(stamped); },
    });
    // The CLI can keep the stream open after `result` for background shells;
    // see `claude-background-hold.ts`.
    const backgroundHold = createClaudePostResultBackgroundHold({
      isTurnBusy: () => awaitingQuestion || pendingApprovalResolvers.size > 0 || pendingUserInputResolvers.size > 0,
    });
    if (!secondaryReadOnly) backgroundTasks = createClaudeBackgroundTaskObserver(args, () => abortRequested ? null : stream, eventCollector);
    for await (const message of readClaudeStreamUntilBackgroundHold(recoverableStream, backgroundHold)) {
      await backgroundTasks?.observe(message);
      if (
        message.type === "system" &&
        (message as SDKSystemMessage).subtype === "init"
      ) {
        claudeQuestionCapabilities.observeInit(message as SDKSystemMessage);
        if (!secondaryReadOnly) {
          recordSharedMcpSession("claude-code", resolvedMcpServers.selection);
          rememberSessionId({
            taskId: args.taskId,
            sessionId: (message as SDKSystemMessage).session_id,
            mcpScopeKey: claudeMcpScopeKey,
          });
          activeSessionId = message.session_id;
          claudeAutoModeNotice.observeInit(message as SDKSystemMessage, stream);
        }
      }
      if (
        message.type === "system" &&
        message.subtype === "files_persisted"
      ) {
        const persistedMessage = message as Extract<SDKMessage, { type: "system" }> & {
          subtype: "files_persisted";
          files?: Array<{ filename?: string }>;
          failed?: Array<{ filename?: string; error?: string }>;
        };
        const changedPaths = (persistedMessage.files ?? [])
          .map((item) => item.filename ?? "")
          .filter(Boolean);
        const { diffEvents, unresolvedPaths } =
          await diffTracker.buildDiffEvents({ changedPaths });
        const fallbackEvents = diffTracker.buildFallbackEvents({
          appliedPaths: diffEvents.length === 0 ? changedPaths : [],
          skippedPaths: unresolvedPaths,
          failedPaths: (persistedMessage.failed ?? []).map((item) => ({
            path: item.filename ?? "",
            error: item.error,
          })),
        });
        const persistedEvents = [...diffEvents, ...fallbackEvents];
        eventCollector.appendMany(persistedEvents);
        persistedEvents.forEach((event) => args.onEvent?.(event));
        continue;
      }

      // Feed hook messages to the subagent tracker for agent_id ↔ toolUseId mapping.
      subagentTracker.processRawMessage(message as Record<string, unknown>);

      // Intercept task_progress messages to emit subagent_progress events with
      // toolUseId correlation instead of generic system events.
      const sysMsg = message as Extract<SDKMessage, { type: "system" }> & {
        subtype?: string;
        summary?: string;
      };
      if (sysMsg.type === "system" && sysMsg.subtype === "task_progress") {
        const summary = sysMsg.summary?.trim();
        if (summary) {
          const progressEvent = buildClaudeSubagentProgressEvent({
            summary,
            resolution: subagentTracker.resolveProgress(
              message as Record<string, unknown>,
            ),
          });
          eventCollector.append(progressEvent);
          args.onEvent?.(progressEvent);
        }
        continue;
      }

      if (message.type === "stream_event") {
        const streamMsg = message as { type: "stream_event"; event: unknown };
        const streamEvent = streamMsg.event as {
          type?: string;
          delta?: { type?: string };
        };
        if (
          streamEvent?.type === "content_block_delta" &&
          streamEvent.delta?.type === "text_delta"
        ) {
          hasStreamedText = true;
        }
        if (
          streamEvent?.type === "content_block_delta" &&
          streamEvent.delta?.type === "thinking_delta"
        ) {
          hasStreamedThinking = true;
        }
      }
      // The CLI can report lost writes after a successful result. Keep the
      // terminal reason intact and never copy session identifiers to the notice.
      if (message.type === "system" && message.subtype === "session_writes_lost") {
        if (abortRequested || reportedWriteLoss || !activeSessionId || message.session_id !== activeSessionId ||
            !Array.isArray(message.lost)) continue;
        const transcript = message.lost.includes("transcript") && Array.isArray(message.transcript_session_ids)
          && message.transcript_session_ids.includes(activeSessionId);
        const config = message.lost.includes("global_config");
        if (!transcript && !config) continue;
        reportedWriteLoss = true;
        // i18n-ignore: canonical transcript markers translated at presentation
        const content = transcript && config ? "Claude transcript and settings writes lost."
          : transcript ? "Claude transcript writes lost." : "Claude settings writes lost.";
        const notice: BridgeEvent = { type: "system", content };
        eventCollector.append(notice);
        args.onEvent?.(notice);
        continue;
      }
      if (message.type === "rate_limit_event" && message.rate_limit_info?.status === "rejected") {
        const info = message.rate_limit_info;
        const reset = info.rateLimitType === "overage" ? info.overageResetsAt ?? info.resetsAt : info.resetsAt;
        usageLimitResetsAt = typeof reset === "number" && Number.isFinite(reset) ? new Date(reset * 1000).toISOString() : undefined;
      }
      finalStopReason = resolveClaudeTurnStopReason({
        message,
        currentStopReason: finalStopReason,
      });
      if (message.type === "result") {
        hasResult = true;
        // In streaming-input mode, `result` leaves the query waiting for input.
        // Close the queue so the iterator can finish after draining buffered
        // steers. Later steers return false and the store queues them as new
        // turns. Let view captures finish first because they need the live query.
        if (!abortRequested) await mcpAppViews.settle();
        inputQueue?.close();
      }
      let normalizedEvents = [
        ...trackModelResolution(message),
        ...mapClaudeMessageToEvents({
          message: secondaryReadOnly ? message : await storeWorkspaceToolResultImages(message, args.workspaceId),
          claudeDebugStream,
          cwd: runtimeCwd,
          ownerAgentIdResolver: subagentTracker,
          ...(!abortRequested && !secondaryReadOnly
            ? { permissionModeNotice: claudeAutoModeNotice }
            : {}),
        }),
      ];
      normalizedEvents = normalizedEvents.map((event) => withTurnRequestMeasurement(event, turnRequest));
      const contextUsage = trackContextUsage(message);
      if (contextUsage) normalizedEvents.push(contextUsage);
      compactTracker.observe(normalizedEvents);
      // Deduplicate: if text/thinking already came through stream_event deltas, skip the
      // full assistant message duplicates (they contain the same content assembled).
      if (
        message.type === "assistant" &&
        (hasStreamedText || hasStreamedThinking)
      ) {
        normalizedEvents = normalizedEvents.filter(
          (event) => event.type !== "text" && event.type !== "thinking",
        );
      }
      // Deduplicate tool events: with includePartialMessages the same tool_use
      // block can appear in multiple partial assistant messages. Only keep the
      // first emission per toolUseId so the UI does not create phantom parts.
      normalizedEvents = normalizedEvents.filter((event) => {
        if (event.type !== "tool" || !event.toolUseId) {
          return true;
        }
        if (emittedToolUseIds.has(event.toolUseId)) {
          return false;
        }
        emittedToolUseIds.add(event.toolUseId);
        return true;
      }).map(toolTiming.stamp);
      // Let the subagent tracker observe tool starts / completions.
      for (const event of normalizedEvents) {
        subagentTracker.trackEvent(event);
      }
      eventCollector.appendMany(normalizedEvents);
      for (const event of normalizedEvents) {
        args.onEvent?.(event);
      }
      mcpAppViews.observe(message, normalizedEvents);
    }

    backgroundTasks?.close();
    const heldBackgroundTasks = backgroundHold.heldTasks();
    if (heldBackgroundTasks && !abortRequested) {
      console.info("[claude-sdk-runtime] ended a turn the CLI held open for background tasks", {
        taskId: args.taskId,
        tasks: heldBackgroundTasks.map((task) => ({ id: task.id, type: task.type })),
      });
      const holdNotice: BridgeEvent = { type: "system", content: buildClaudeBackgroundHoldNotice(heldBackgroundTasks) };
      eventCollector.append(holdNotice);
      args.onEvent?.(holdNotice);
    }

    const compactError = compactTracker.finish(abortRequested);
    if (compactError && finalStopReason !== "runtime_failure") {
      eventCollector.append(compactError);
      args.onEvent?.(compactError);
      finalStopReason = "runtime_failure";
    }
    if (!abortRequested && !hasResult && !heldBackgroundTasks && processExited()) {
      eventCollector.append(transportExit);
      args.onEvent?.(transportExit);
      finalStopReason = "runtime_failure";
    }
    const terminalStopReason = resolveClaudeStreamTerminalStopReason({
      abortRequested,
      currentStopReason: finalStopReason,
    });
    const done: BridgeEvent = awaitingQuestion ? { type: "done", stop_reason: RUN_QUESTION_WAIT_STOP_REASON } : terminalStopReason
      ? { type: "done", stop_reason: terminalStopReason, ...(terminalStopReason === "usage_limit" && usageLimitResetsAt ? { usageLimitResetsAt } : {}) }
      : { type: "done" };
    if (eventCollector.overflowed) {
      for (const overflowEvent of CLAUDE_OVERFLOW_TAIL_EVENTS) {
        eventCollector.appendTail(overflowEvent);
      }
      args.onEvent?.(done);
    } else if (events[events.length - 1]?.type !== "done") {
      eventCollector.appendTail(done);
      args.onEvent?.(done);
    }

    return events;
  } catch (error) {
    // Distinguish abort (user-initiated cancel / stream.close()) from real failures.
    const isAbort =
      (error instanceof Error && error.name === "AbortError") ||
      (error instanceof Error && /aborted|cancel/i.test(error.message));
    if (isAbort) {
      console.info("[provider-runtime] Claude turn aborted", {
        taskId: args.taskId,
      });
      const abortEvents: BridgeEvent[] = [
        { type: "done", stop_reason: awaitingQuestion ? RUN_QUESTION_WAIT_STOP_REASON : "user_abort" },
      ];
      abortEvents.forEach((event) => args.onEvent?.(event));
      return abortEvents;
    }
    console.warn(
      "[provider-runtime] Claude SDK unavailable",
      error,
      diagnostics,
    );
    const failureEvents: BridgeEvent[] = [
      ...(!hasResult && processExited() ? [transportExit] : []),
      {
        type: "error",
        message: `Claude runtime failure: ${toText(error)} | diagnostics=${toText(
          diagnostics ?? {
            executablePath: selectedClaudePath || "<sdk-default>",
          },
        )}`,
        recoverable: true,
      },
      { type: "done", stop_reason: "runtime_failure" },
    ];
    failureEvents.forEach((event) => args.onEvent?.(event));
    return failureEvents;
  } finally {
    backgroundTasks?.close();
    // ── Cleanup pending resolvers ───────────────────────────────────────
    // If the turn was aborted while waiting for user approval/input, the
    // SDK's options.signal SHOULD abort the pending waitForClaudeToolDecision
    // promise.  However, as a safety net (in case the SDK doesn't propagate
    // abort to canUseTool signals), we forcibly resolve all pending resolvers
    // so that no promise hangs indefinitely.
    for (const [id, resolver] of pendingApprovalResolvers) {
      try {
        resolver(false);
      } catch {
        // Resolver may have already been settled — ignore.
      }
      pendingApprovalResolvers.delete(id);
    }
    for (const [id, resolver] of pendingUserInputResolvers) {
      try {
        resolver({ denied: true });
      } catch {
        // Resolver may have already been settled — ignore.
      }
      pendingUserInputResolvers.delete(id);
    }

    // Close the steering input queue so any racing steer attempt gets a clean
    // rejection instead of buffering into a closed turn forever.
    try {
      inputQueue?.close();
    } catch {
      // close() is idempotent — ignore.
    }

    // Ensure the SDK stream is closed (idempotent).
    try {
      stream?.close();
    } catch {
      // stream.close() may throw if already closed — ignore.
    }

    releaseCurrentRun();
    if (activeRunByTask.get(taskKey) === chainedRun) {
      activeRunByTask.delete(taskKey);
    }
  }
}

// ── Auto PR description suggestion ──────────────────────────────────────────
// Runs a lightweight, single-turn Claude query to produce a pull request title
// and description based on the branch diff and commit log.  Intentionally
// isolated from the main task session so the query never appears in the user's
// conversation.

export async function suggestClaudePRDescription(args: {
  cwd?: string;
  prompt: string;
  model?: string;
}): Promise<{ ok: boolean; title?: string; body?: string }> {
  try {
    const mod = await getPrewarmedSdkModule();
    const queryFn = (
      mod as { query?: typeof import("@anthropic-ai/claude-agent-sdk").query }
    ).query;
    if (!queryFn) {
      return { ok: false };
    }

    const claudeExecutablePath = getPrewarmedExecutablePath();
    const prPrompt = args.prompt.trim();
    if (!prPrompt) {
      return { ok: false };
    }

    // The prompt carries the diff and log: no tools, MCP or settings, as
    // every read-only utility (`buildClaudeReadOnlyPromptOptions`).
    const stream = queryFn({
      prompt: prPrompt,
      options: buildClaudeReadOnlyPromptOptions({
        abortController: new AbortController(),
        cwd: args.cwd || process.cwd(),
        model: args.model?.trim() || DEFAULT_CLAUDE_HAIKU_MODEL,
        claudeExecutablePath,
      }),
    }) as Query;

    const textParts: string[] = [];
    for await (const message of stream) {
      if (message.type === "assistant") {
        const assistantMsg = message as SDKAssistantMessage;
        const contentBlocks = assistantMsg.message?.content;
        if (!Array.isArray(contentBlocks)) continue;
        for (const block of contentBlocks) {
          const b = block as { type?: string; text?: string };
          if (b.type === "text" && b.text) {
            textParts.push(b.text);
          }
        }
      }
    }

    const fullText = textParts.join("").trim();
    const { title, body } = parsePullRequestSuggestionResponse(fullText);

    return title || body ? { ok: true, title, body } : { ok: false };
  } catch {
    return { ok: false };
  }
}

// ── Pre-PR diff review ──────────────────────────────────────────────────────
// Runs a single-turn Claude review over the PR diff before the branch is pushed.
// This is deliberately isolated from the user's chat session and returns a
// structured best-effort result so PR creation can continue on model failure.

export async function reviewClaudeWorktreeDiff(args: {
  cwd?: string;
  diff: string;
  workingTreeDiff: string;
  commitLog: string;
  fileList: string;
  baseBranch: string;
  headBranch: string;
  agentsContent?: string;
  model?: string;
  mode?: "review" | "intent";
  intentContext?: string;
}): Promise<{ ok: boolean; findings?: PrePrReviewFinding[] }> {
  try {
    const mod = await getPrewarmedSdkModule();
    const queryFn = (
      mod as { query?: typeof import("@anthropic-ai/claude-agent-sdk").query }
    ).query;
    if (!queryFn) {
      return { ok: false };
    }

    const claudeExecutablePath = getPrewarmedExecutablePath();
    const reviewPrompt =
      args.mode === "intent"
        ? buildIntentGuardPrompt({
            diff: args.diff,
            workingTreeDiff: args.workingTreeDiff,
            fileList: args.fileList,
            intentContext: args.intentContext ?? "",
          })
        : buildReviewDiffPrompt(args);

    // The diff under review is untrusted: no tools, MCP or settings.
    const stream = queryFn({
      prompt: reviewPrompt,
      options: buildClaudeReadOnlyPromptOptions({
        abortController: new AbortController(),
        cwd: args.cwd || process.cwd(),
        model: args.model?.trim() || "claude-sonnet-5",
        claudeExecutablePath,
      }),
    }) as Query;

    const textParts: string[] = [];
    for await (const message of stream) {
      if (message.type === "assistant") {
        const assistantMsg = message as SDKAssistantMessage;
        const contentBlocks = assistantMsg.message?.content;
        if (!Array.isArray(contentBlocks)) continue;
        for (const block of contentBlocks) {
          const b = block as { type?: string; text?: string };
          if (b.type === "text" && b.text) {
            textParts.push(b.text);
          }
        }
      }
    }

    return { ok: true, findings: parseReviewFindings(textParts.join("")) };
  } catch {
    return { ok: false };
  }
}
