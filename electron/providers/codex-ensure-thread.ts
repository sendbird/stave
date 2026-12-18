import { providerAccountKey } from "../provider-accounts/runtime-scope";
import { requireCompactResumeSession } from "../../src/lib/providers/native-compaction";
import { resolveProviderResumeSessionId } from "../../src/lib/providers/provider-request-translators";
import {
  buildCodexThreadResumeParams,
  buildCodexThreadStartParams,
  type CodexConfigOverrides,
} from "./codex-app-server-params";
import {
  isCodexModelUnavailableError,
  toErrorMessage,
} from "./codex-app-server-errors";
import {
  currentCodexConnectionModels,
  noteCodexModelRefused,
  resolveCodexModelRetryFallback,
  resolveUnadvertisedCodexModelFallback,
} from "./codex-model-availability";
import { canResumeCodexThreadAfterInterrupt } from "./codex-orphan-turn-cleanup";
import { codexAutoReviewRetryOptions } from "./codex-runtime-capabilities";
import {
  buildCodexDeveloperInstructions,
  buildCodexInstructionProfileKey,
  buildCodexThreadKey,
  resolveCodexInstructionRefresh,
  CODEX_NATIVE_BROWSER_PLUGIN_ID,
  CODEX_CUA_PLUGIN_ID,
} from "./codex-runtime-config";
import {
  forgetCodexThreadSessionsForExecutable,
  forgetCodexThreadSessionsForTask,
  rememberCodexThreadSession,
  resolveCodexThreadSession,
} from "./codex-thread-session";
import type { StreamTurnArgs } from "./types";

// Remember the profile only once the native thread receives it. A structured
// refresh stays active on future turns so compaction can retain the update.
const instructionProfileByThreadKey = new Map<string, {
  threadId: string;
  profile: string;
  structuredRefresh: boolean;
}>();
const freshCodexThreadExecutables = new Set<string>();
const mcpProfileByThreadKey = new Map<
  string,
  { threadId: string; profile: string }
>();

type CodexEnsureThreadClient = {
  request<T>(method: string, params: unknown): Promise<T>;
  threadLifetime: {
    acquire(threadId: string, options?: { reload?: boolean }): Promise<() => void>;
  };
};

export type CodexEnsuredThread = {
  threadId: string;
  threadKey: string;
  resolvedModel: string | undefined;
  resumedThreadId: string | null;
  releaseThread: () => void;
  instructionRefresh: string | null;
  commitInstructionRefresh: (structured: boolean) => void;
  fallbackModel: string | undefined;
  /** The reviewer the thread response reports; absent on servers without it. */
  approvalsReviewer?: unknown;
  /** Set when App Server refused auto-review and the thread started without it. */
  autoReviewRejected?: true;
};

type CodexThreadResponse = { thread: { id: string }; model?: string; approvalsReviewer?: unknown };

function resolveCodexResumeThreadFallback(args: {
  conversation?: StreamTurnArgs["conversation"];
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
}) {
  return resolveProviderResumeSessionId({
    conversation: args.conversation,
    fallbackResumeId: args.runtimeOptions?.codexResumeThreadId,
  });
}

export function forgetCodexInstructionProfilesForExecutable(
  executablePath: string,
) {
  for (const threadKey of forgetCodexThreadSessionsForExecutable(
    providerAccountKey("codex", executablePath),
  )) {
    instructionProfileByThreadKey.delete(threadKey);
    mcpProfileByThreadKey.delete(threadKey);
  }
  freshCodexThreadExecutables.add(providerAccountKey("codex", executablePath));
}

export function forgetCodexInstructionProfilesForTask(taskId: string) {
  for (const threadKey of forgetCodexThreadSessionsForTask(taskId)) {
    instructionProfileByThreadKey.delete(threadKey);
    mcpProfileByThreadKey.delete(threadKey);
  }
}

export async function ensureCodexThread(args: {
  client: CodexEnsureThreadClient;
  executablePath: string;
  taskId?: string;
  cwd: string;
  input?: string;
  conversation?: StreamTurnArgs["conversation"];
  runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  ephemeral?: boolean;
  /**
   * Start a new thread: neither the conversation's stored thread nor this
   * account's cached one is resumed; the new thread replaces the cached one.
   */
  fresh?: boolean;
  configOverrides?: CodexConfigOverrides;
  sharedMcpEntryIds?: readonly string[];
  boundSecretFingerprint?: string;
  /**
   * A secondary read-only run must not delegate to a Worker-mode subagent: it is
   * a bounded analysis pass, and a worker would escape both its turn budget and
   * its read-only contract. Mirrors the Claude adapter's gate.
   */
  secondaryReadOnly?: boolean;
  /** Gates the Lens instruction block; see `buildCodexDeveloperInstructions`. */
  hasStaveLocalMcp?: boolean;
  mcpDelegationPrompt?: string | null;
  turnGrants?: StreamTurnArgs["staveTurnGrants"];
  structuredContext?: boolean;
  /** Set on the one retry that substitutes the previous same-rung model (GPT-6 Sol, GPT-5.6 Terra) for an unavailable current one. */
  modelFallbackAttempted?: boolean;
}): Promise<CodexEnsuredThread> {
  // A model the runtime's catalog (or the API connection) does not list yet,
  // a release still rolling out, can be refused only once a turn runs, after
  // the thread-start retry below. Start on the listed predecessor instead; the
  // thread key follows it.
  const connectionModels = currentCodexConnectionModels();
  if (!args.modelFallbackAttempted) {
    const unadvertisedFallback = await resolveUnadvertisedCodexModelFallback({
      model: args.runtimeOptions?.model,
      request: <T>(method: string, params: unknown) => args.client.request<T>(method, params),
      connectionModels,
      owner: args.client,
    });
    if (unadvertisedFallback) {
      return ensureCodexThread({
        ...args,
        runtimeOptions: { ...args.runtimeOptions, model: unadvertisedFallback },
        modelFallbackAttempted: true,
      });
    }
  }
  const threadKey = buildCodexThreadKey({
    taskId: args.taskId,
    cwd: args.cwd,
    runtimeOptions: args.runtimeOptions,
    boundSecretFingerprint: args.boundSecretFingerprint,
  });
  const instructionArgs = {
    runtimeOptions: args.runtimeOptions,
    mcpDelegationPrompt: args.mcpDelegationPrompt,
    ...(args.secondaryReadOnly ? { secondaryReadOnly: true } : {}),
    ...(args.hasStaveLocalMcp ? { hasStaveLocalMcp: true } : {}),
  };
  const instructionProfile = buildCodexInstructionProfileKey(instructionArgs);
  const developerInstructions = buildCodexDeveloperInstructions(instructionArgs);
  const configOverrides = args.mcpDelegationPrompt && developerInstructions
    ? { ...args.configOverrides, developer_instructions: developerInstructions }
    : args.configOverrides;
  let resumeThreadId = args.fresh ? undefined : resolveCodexThreadSession({
    threadKey,
    executablePath: providerAccountKey("codex", args.executablePath),
    ephemeral: args.ephemeral,
    turnGrants: args.turnGrants,
    fallbackThreadId: freshCodexThreadExecutables.has(providerAccountKey("codex", args.executablePath))
      ? undefined
      : resolveCodexResumeThreadFallback({
          conversation: args.conversation,
          runtimeOptions: args.runtimeOptions,
        }),
  });
  if (resumeThreadId && !(await canResumeCodexThreadAfterInterrupt(resumeThreadId))) {
    if (args.runtimeOptions?.codexResumeThreadId?.trim()) {
      throw new Error("Previous Codex turn is still stopping. Start a new session to continue safely.");
    }
    resumeThreadId = undefined;
  }

  requireCompactResumeSession(
    args.conversation?.input.content ?? args.input ?? "",
    resumeThreadId,
  );

  const browserOverrides = [
    CODEX_NATIVE_BROWSER_PLUGIN_ID,
    CODEX_CUA_PLUGIN_ID,
  ].map((id) => args.configOverrides?.[`plugins.${id}.enabled`]);
  if (args.runtimeOptions?.providerBrowserBackend === "browse") {
    browserOverrides.push(args.configOverrides?.["mcp_servers.browse.command"], args.configOverrides?.["mcp_servers.browse.args"]);
  }
  const mcpProfile = args.sharedMcpEntryIds !== undefined || browserOverrides.some((value) => value !== undefined)
    ? JSON.stringify({ browserOverrides, sharedMcpEntryIds: args.sharedMcpEntryIds ?? [] })
    : undefined;
  const previousMcpProfile = mcpProfileByThreadKey.get(threadKey);
  // A warm App Server resume retains the loaded thread's MCP inventory even
  // when config overrides change. Unsubscribe before cold-resuming the same
  // conversation when browser access or shared MCP changes (or after an app restart).
  const reloadMcp =
    mcpProfile !== undefined &&
    (previousMcpProfile?.threadId !== resumeThreadId ||
      previousMcpProfile?.profile !== mcpProfile);
  let releaseThread = resumeThreadId
    ? await args.client.threadLifetime.acquire(resumeThreadId, {
        reload: reloadMcp,
      })
    : undefined;
  try {
    const response = resumeThreadId
      ? await args.client.request<CodexThreadResponse>("thread/resume", {
          ...buildCodexThreadResumeParams({
            threadId: resumeThreadId,
            cwd: args.cwd,
            runtimeOptions: args.runtimeOptions,
            // Forward caller config overrides on resume too. Previously dropped
            // here, which silently discarded MCP-isolation and injected-secret
            // shell env whenever a thread resumed instead of starting fresh.
            configOverrides,
            ...(args.secondaryReadOnly ? { secondaryReadOnly: true } : {}),
            ...(args.hasStaveLocalMcp ? { hasStaveLocalMcp: true } : {}),
          }),
        })
      : await args.client.request<CodexThreadResponse>(
          "thread/start",
          buildCodexThreadStartParams({
            cwd: args.cwd,
            runtimeOptions: args.runtimeOptions,
            ...(args.ephemeral
              ? {
                  ephemeral: true,
                  sandbox: "read-only" as const,
                  approvalPolicy: "never" as const,
                }
              : {}),
            configOverrides,
            ...(args.secondaryReadOnly ? { secondaryReadOnly: true } : {}),
            ...(args.hasStaveLocalMcp ? { hasStaveLocalMcp: true } : {}),
          }),
        );
    const threadId = response.thread.id;
    releaseThread ??= await args.client.threadLifetime.acquire(threadId);
    let instructionRefresh: string | null = null;
    const commitInstructionRefresh = (structured: boolean) => {
      if (!args.ephemeral) instructionProfileByThreadKey.set(threadKey, {
        threadId,
        profile: instructionProfile,
        structuredRefresh: structured,
      });
    };
    if (!args.ephemeral) {
      if (mcpProfile !== undefined) {
        mcpProfileByThreadKey.set(threadKey, {
          threadId,
          profile: mcpProfile,
        });
      }
      rememberCodexThreadSession({
        threadKey,
        threadId,
        executablePath: providerAccountKey("codex", args.executablePath),
        turnGrants: args.turnGrants,
      });
      const previous = instructionProfileByThreadKey.get(threadKey);
      instructionRefresh = resolveCodexInstructionRefresh({
        resumed: Boolean(resumeThreadId),
        previousProfile: previous?.threadId === threadId && !(args.structuredContext && previous.structuredRefresh)
          ? previous.profile
          : undefined,
        currentProfile: instructionProfile,
        developerInstructions,
      });
      if (!resumeThreadId) commitInstructionRefresh(false);
    }
    return {
      threadId,
      threadKey,
      resolvedModel: response.model,
      resumedThreadId: resumeThreadId ?? null,
      releaseThread,
      instructionRefresh,
      commitInstructionRefresh,
      fallbackModel: args.modelFallbackAttempted
        ? args.runtimeOptions?.model
        : undefined,
      ...(response.approvalsReviewer !== undefined
        ? { approvalsReviewer: response.approvalsReviewer }
        : {}),
    };
  } catch (error) {
    releaseThread?.();
    const fallbackModel = args.modelFallbackAttempted
      ? undefined
      : resolveCodexModelRetryFallback({
          model: args.runtimeOptions?.model,
          connectionModels,
        });
    if (
      fallbackModel &&
      isCodexModelUnavailableError(toErrorMessage(error))
    ) {
      noteCodexModelRefused({ owner: args.client, model: args.runtimeOptions?.model });
      const started = await ensureCodexThread({
        ...args,
        runtimeOptions: { ...args.runtimeOptions, model: fallbackModel },
        modelFallbackAttempted: true,
      });
      return { ...started, fallbackModel };
    }
    // One retry as Auto was before auto-review; the retry no longer asks for it.
    const autoReviewRetry = codexAutoReviewRetryOptions(args.runtimeOptions, error);
    if (autoReviewRetry) {
      const started = await ensureCodexThread({ ...args, runtimeOptions: autoReviewRetry });
      return { ...started, autoReviewRejected: true };
    }
    throw error;
  }
}
