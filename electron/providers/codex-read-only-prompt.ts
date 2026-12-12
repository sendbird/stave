import type { BridgeEvent, StreamTurnArgs } from "./types";
import { isRecord, toTrimmedString } from "./codex-app-server-json";
import { DEFAULT_READ_ONLY_PROMPT_LABEL } from "./read-only-prompt-labels";
import type { CodexNormalizedTokenUsage } from "./codex-token-usage";
import {
  buildCodexSecondaryServerRequestDenial,
  resolveCodexIsolationConfigOverrides,
  type CodexConfigOverrides,
} from "./codex-app-server-params";
import { isCodexModelUnavailableError } from "./codex-app-server-errors";
import {
  noteCodexModelRefused,
  resolveCodexModelRetryFallback,
  resolveUnadvertisedCodexModelFallback,
} from "./codex-model-availability";

type UsageEvent = Extract<BridgeEvent, { type: "usage" }>;
type RuntimeOptions = StreamTurnArgs["runtimeOptions"];
const DEFAULT_CODEX_READ_ONLY_CLEANUP_TIMEOUT_MS = 2_000;

type JsonRpcMessage = {
  id?: unknown;
  method?: string;
  params?: unknown;
};

type Request = <T = unknown>(method: string, params: unknown) => Promise<T>;

type Respond = (requestId: unknown, result: unknown) => Promise<unknown>;

type BuildThreadStartParams = (args: {
  cwd: string;
  runtimeOptions?: RuntimeOptions;
  ephemeral?: boolean;
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
  approvalPolicy?: "never" | "on-request" | "on-failure" | "untrusted";
  configOverrides?: CodexConfigOverrides;
  isolated?: boolean;
}) => unknown;

type BuildThreadResumeParams = (args: {
  threadId: string;
  cwd: string;
  runtimeOptions?: RuntimeOptions;
  configOverrides?: CodexConfigOverrides;
  secondaryReadOnly?: boolean;
}) => unknown;

type BuildTurnStartParams = (args: {
  threadId: string;
  prompt: string;
  cwd: string;
  runtimeOptions?: RuntimeOptions;
  outputSchema?: unknown;
}) => unknown;

export type CodexReadOnlyPromptArgs = {
  cwd?: string;
  prompt: string;
  model?: string;
  outputSchema?: unknown;
  runtimeOptions?: RuntimeOptions;
  signal?: AbortSignal;
  isolated?: boolean;
  /** Host-owned mode for bounded route classification, never a primary turn. */
  routeClassification?: boolean;
  /**
   * No tool at all: the shell, exec, apps and image viewing are switched off
   * for the thread, so the model can only answer from the prompt. A read-only
   * sandbox alone still lets it run local commands without asking.
   */
  toolsDisabled?: boolean;
  /** Native session for the same isolated role lane, never the primary. */
  resumeSessionId?: string;
  /** Keeps a successful role lane available for a later bounded call. */
  preserveSession?: boolean;
  /** Caller-facing name used in failure text. See `read-only-prompt-labels.ts`. */
  label?: string;
  /**
   * Sign-of-life while the turn runs. `turn/start` does not resolve until the
   * model has finished, so without this the caller cannot distinguish a model
   * that is thinking from a wedged thread for the whole call.
   */
  onProgress?: (progress: { lastItemType: string }) => void;
};

/**
 * Every tool a read-only Codex thread could still run, switched off. Checked
 * against Codex 0.162.1's tool plan: an active plugin's MCP servers join the
 * thread apart from `mcp_servers`, so plugins are switched off as a whole;
 * image viewing became the `view_image` feature (the `tools.view_image` key
 * stays for older builds); image generation, which reads referenced local
 * images, and the plan tool are off too. Subagents need both the
 * `multi_agent` features and `agents.enabled` off: a model's catalog entry
 * can choose v2 delegation over the features alone. A key a build does not
 * know is ignored with a warning, never a config error. What remains,
 * `apply_patch`, cannot write in the read-only sandbox.
 */
export const CODEX_TOOLLESS_CONFIG_OVERRIDES: CodexConfigOverrides = {
  "features.shell_tool": false,
  "features.unified_exec": false,
  "features.apps": false,
  "features.plugins": false,
  "features.multi_agent": false,
  "features.multi_agent_v2": false,
  "features.view_image": false,
  "features.image_generation": false,
  "agents.enabled": false,
  "tools.view_image": false,
  "tools.update_plan.enabled": false,
  network_access: false,
  web_search: "disabled",
};

export type CodexReadOnlyPromptResult = {
  ok: boolean;
  text?: string;
  /**
   * Model the isolated thread ran on: as App Server reported it, or the
   * same-rung predecessor Stave started it on when the requested model was
   * not listed or not available.
   */
  model?: string;
  usage?: UsageEvent;
  nativeSessionId?: string;
  sessionReused?: boolean;
  aborted?: boolean;
  detail?: string;
};

function extractLatestAgentMessageTextFromTurn(turn: unknown) {
  if (!isRecord(turn) || !Array.isArray(turn.items)) {
    return "";
  }
  for (let index = turn.items.length - 1; index >= 0; index -= 1) {
    const item = turn.items[index];
    if (
      isRecord(item) &&
      item.type === "agentMessage" &&
      typeof item.text === "string"
    ) {
      return item.text;
    }
  }
  return "";
}

function extractErrorMessage(params: Record<string, unknown> | null) {
  if (!params) {
    return null;
  }
  const directMessage = toTrimmedString(params.message);
  if (directMessage) {
    return directMessage;
  }
  const error = isRecord(params.error) ? params.error : null;
  if (!error) {
    return null;
  }
  const errorMessage = toTrimmedString(error.message);
  if (errorMessage) {
    return errorMessage;
  }
  const nestedError = isRecord(error.error) ? error.error : null;
  return toTrimmedString(nestedError?.message);
}

async function waitForCleanup(args: {
  task: Promise<unknown>;
  timeoutMs: number;
}) {
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      args.task,
      new Promise<void>((resolve) => {
        timeoutHandle = setTimeout(resolve, args.timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

type CodexReadOnlyPromptClientArgs = Omit<CodexReadOnlyPromptArgs, "cwd"> & {
  runtimeCwd: string;
  request: Request;
  /**
   * Answers server->client requests raised on this ephemeral thread. Without
   * it an approval or elicitation request for the read-only thread is never
   * answered: the primary turn's subscriber does not own this thread, so the
   * call would simply hang until the caller's deadline.
   */
  respond?: Respond;
  subscribe: (listener: (message: JsonRpcMessage) => void) => () => void;
  /** The client's whole-turn usage (`CodexThreadTokenUsage.read`). */
  readTurnUsage: (threadId: string, turnId: string) => CodexNormalizedTokenUsage | null;
  buildThreadStartParams: BuildThreadStartParams;
  buildThreadResumeParams?: BuildThreadResumeParams;
  buildTurnStartParams: BuildTurnStartParams;
  cleanupTimeoutMs?: number;
  /** Caches the runtime's model catalog per App Server client. */
  modelCatalogOwner?: object;
  /** Pinned models of the selected API connection; undefined for a sign-in account. */
  connectionModels?: readonly string[];
};

/**
 * Runs a read-only prompt on the requested model. A model the runtime's
 * catalog does not list yet starts on its listed same-rung predecessor, and a
 * new thread whose model the runtime reports as unavailable is retried once on
 * that predecessor: the failed thread is read-only and is deleted, so nothing
 * it did survives the retry. A resumed session is not retried, because its
 * history already holds the prompt.
 */
export async function runCodexReadOnlyPromptWithClient(
  args: CodexReadOnlyPromptClientArgs,
): Promise<CodexReadOnlyPromptResult> {
  const requestedModel = args.model?.trim() || args.runtimeOptions?.model?.trim();
  if (args.signal?.aborted || !requestedModel) {
    return runCodexReadOnlyPromptOnce(args);
  }
  const withModel = (model: string): CodexReadOnlyPromptClientArgs => ({
    ...args,
    model,
    runtimeOptions: { ...args.runtimeOptions, model },
  });
  const catalogOwner = args.modelCatalogOwner ?? args.request;
  const reportModel = (result: CodexReadOnlyPromptResult, model: string) =>
    result.ok && !result.model ? { ...result, model } : result;
  const unadvertisedFallback = await resolveUnadvertisedCodexModelFallback({
    model: requestedModel,
    request: args.request,
    connectionModels: args.connectionModels,
    owner: catalogOwner,
  });
  if (unadvertisedFallback) {
    return reportModel(
      await runCodexReadOnlyPromptOnce(withModel(unadvertisedFallback)),
      unadvertisedFallback,
    );
  }
  const result = await runCodexReadOnlyPromptOnce(args);
  if (
    result.ok ||
    result.aborted ||
    args.signal?.aborted ||
    !isCodexModelUnavailableError(result.detail ?? "")
  ) {
    return result;
  }
  noteCodexModelRefused({ owner: catalogOwner, model: requestedModel });
  const fallbackModel = resolveCodexModelRetryFallback({
    model: requestedModel,
    connectionModels: args.connectionModels,
  });
  if (!fallbackModel || args.resumeSessionId?.trim()) return result;
  return reportModel(
    await runCodexReadOnlyPromptOnce(withModel(fallbackModel)),
    fallbackModel,
  );
}

async function runCodexReadOnlyPromptOnce(
  args: CodexReadOnlyPromptClientArgs,
): Promise<CodexReadOnlyPromptResult> {
  const label = args.label?.trim() || DEFAULT_READ_ONLY_PROMPT_LABEL;
  if (args.signal?.aborted) {
    return { ok: false, aborted: true, detail: `${label} was aborted.` };
  }

  const model = args.model?.trim() || args.runtimeOptions?.model?.trim();
  const readOnlyRuntimeOptions: RuntimeOptions = {
    ...args.runtimeOptions,
    ...(model ? { model } : {}),
    codexFileAccess: "read-only",
    codexNetworkAccess: false,
    codexApprovalPolicy: "never",
  };

  let threadId = "";
  let turnId = "";
  let unsubscribe: (() => void) | null = null;
  let aborted = false;
  let resolveCompletion: (() => void) | null = null;
  let interruptRequest: Promise<unknown> | null = null;
  let keepThread = false;
  let sessionReused = false;
  const requestInterrupt = () => {
    if (!threadId || !turnId || interruptRequest) {
      return;
    }
    interruptRequest = args
      .request("turn/interrupt", { threadId, turnId })
      .catch(() => undefined);
  };
  let resolveAborted: () => void = () => {};
  const abortedSignal = new Promise<void>((resolve) => {
    resolveAborted = resolve;
  });
  const abort = () => {
    aborted = true;
    requestInterrupt();
    resolveCompletion?.();
    resolveAborted();
  };
  args.signal?.addEventListener("abort", abort, { once: true });
  /**
   * Races a request against the abort.
   *
   * `turn/start` does not resolve until the model has finished generating, so
   * awaiting it directly means an abort cannot take effect until the work it
   * was meant to cancel has already been paid for — and there is no `turnId`
   * to interrupt with until it resolves, so `requestInterrupt` no-ops for that
   * whole window. Bailing out here instead falls through to the `finally`,
   * which deletes the ephemeral thread; that is what actually stops the turn
   * server-side.
   *
   * A rejection arriving after the abort already won the race is discarded by
   * `Promise.race` rather than going unhandled, since race attaches a handler
   * to every entrant.
   */
  const raceAbort = <T>(task: Promise<T>) =>
    Promise.race([
      task.then((value) => ({ aborted: false as const, value })),
      abortedSignal.then(() => ({ aborted: true as const })),
    ]);

  try {
    const account = await args.request<{
      account: unknown | null;
      requiresOpenaiAuth: boolean;
    }>("account/read", { refreshToken: true });
    if (aborted) {
      return { ok: false, aborted: true, detail: `${label} was aborted.` };
    }
    if (!account.account && account.requiresOpenaiAuth) {
      return { ok: false, detail: "Codex authentication is required." };
    }

    /**
     * `isolated` only *instructs* the model to avoid MCP; every registered
     * server stays reachable until it is disabled for this thread. Resolving
     * the overrides is therefore mandatory — if they cannot be resolved the
     * call is refused rather than run with weaker isolation than it claims.
     */
    const resolvedIsolationOverrides: CodexConfigOverrides | undefined =
      args.isolated
        ? await resolveCodexIsolationConfigOverrides({
            request: args.request,
            cwd: args.runtimeCwd,
          })
        : undefined;
    const isolatedConfigOverrides: CodexConfigOverrides | undefined = args.toolsDisabled
      ? { ...resolvedIsolationOverrides, ...CODEX_TOOLLESS_CONFIG_OVERRIDES }
      : resolvedIsolationOverrides;
    if (aborted) {
      return { ok: false, aborted: true, detail: `${label} was aborted.` };
    }

    const resumeSessionId = args.resumeSessionId?.trim();
    const threadResponse = resumeSessionId && args.buildThreadResumeParams
      ? await args.request<{ thread: { id: string }; model?: string }>(
          "thread/resume",
          args.buildThreadResumeParams({
            threadId: resumeSessionId,
            cwd: args.runtimeCwd,
            runtimeOptions: readOnlyRuntimeOptions,
            ...(isolatedConfigOverrides
              ? { configOverrides: isolatedConfigOverrides }
              : {}),
            secondaryReadOnly: true,
          }),
        )
      : await args.request<{ thread: { id: string }; model?: string }>(
          "thread/start",
          args.buildThreadStartParams({
            cwd: args.runtimeCwd,
            runtimeOptions: readOnlyRuntimeOptions,
            ephemeral: !args.preserveSession,
            sandbox: "read-only",
            approvalPolicy: "never",
            ...(isolatedConfigOverrides
              ? { configOverrides: isolatedConfigOverrides }
              : {}),
            isolated: args.isolated,
          }),
        );
    threadId = threadResponse.thread.id;
    sessionReused = Boolean(
      resumeSessionId && threadId === resumeSessionId,
    );
    if (aborted) {
      return { ok: false, aborted: true, detail: `${label} was aborted.` };
    }

    let resolvedModel = toTrimmedString(threadResponse.model);
    const earlyModelByTurn = new Map<string, string | null>();
    let latestAgentMessageText = "";
    let latestUsage: UsageEvent | undefined;
    let failureMessage: string | null = null;
    const waitForCompletion = new Promise<void>((resolve) => {
      resolveCompletion = resolve;
    });

    unsubscribe = args.subscribe((message) => {
      if (!message.method) {
        return;
      }
      const params = isRecord(message.params) ? message.params : null;
      const isRequest = Object.prototype.hasOwnProperty.call(message, "id");
      if (isRequest) {
        // This thread is read-only, sandboxed, and has no user attached, so any
        // interactive or privileged request is declined immediately rather than
        // left unanswered.
        if (params?.threadId !== threadId) {
          return;
        }
        const denial = buildCodexSecondaryServerRequestDenial(message.method);
        if (denial && args.respond) {
          void args.respond(message.id, denial).catch(() => undefined);
        }
        failureMessage = `${label} requested an interactive or privileged operation and was stopped.`;
        resolveCompletion?.();
        return;
      }
      if (params?.threadId !== threadId) {
        // A global `error` notification carries no thread id, so it must still
        // fail the call fast instead of waiting for the caller's deadline.
        if (message.method === "error" && params?.threadId === undefined) {
          failureMessage =
            extractErrorMessage(params) ??
            "Codex App Server read-only turn failed.";
          resolveCompletion?.();
        }
        return;
      }

      if (message.method === "model/rerouted" && typeof params.turnId === "string") {
        const rerouted = toTrimmedString(params.toModel);
        if (!turnId) earlyModelByTurn.set(params.turnId, rerouted);
        else if (params.turnId === turnId) resolvedModel = rerouted;
        return;
      }

      if (message.method === "item/completed") {
        const item = isRecord(params.item) ? params.item : null;
        if (item?.type === "agentMessage" && typeof item.text === "string") {
          latestAgentMessageText = item.text;
        }
        if (typeof item?.type === "string") {
          args.onProgress?.({ lastItemType: item.type });
        }
        return;
      }

      if (message.method === "thread/tokenUsage/updated") {
        // The App Server client has already recorded this notification; read
        // the whole turn so far, not `last` (one model request).
        const usage = args.readTurnUsage(
          threadId,
          typeof params.turnId === "string" ? params.turnId : turnId,
        );
        if (usage) {
          latestUsage = { type: "usage", ...usage };
        }
        return;
      }

      if (message.method === "turn/completed") {
        const turn = isRecord(params.turn) ? params.turn : null;
        const turnText = extractLatestAgentMessageTextFromTurn(turn);
        if (turnText) {
          latestAgentMessageText = turnText;
        }
        const error = isRecord(turn?.error) ? turn.error : null;
        if (turn?.status === "failed") {
          failureMessage =
            typeof error?.message === "string"
              ? error.message
              : "Codex App Server read-only turn failed.";
        }
        resolveCompletion?.();
        return;
      }

      if (message.method === "error") {
        failureMessage =
          extractErrorMessage(params) ??
          "Codex App Server read-only turn failed.";
        resolveCompletion?.();
      }
    });

    const turnOutcome = await raceAbort(
      args.request<{
        turn: {
          id: string;
          status?: string;
          error?: { message?: string | null } | null;
          items?: unknown[];
        };
      }>(
        "turn/start",
        args.buildTurnStartParams({
          threadId,
          cwd: args.runtimeCwd,
          prompt: args.prompt,
          runtimeOptions: readOnlyRuntimeOptions,
          outputSchema: args.outputSchema,
        }),
      ),
    );
    if (turnOutcome.aborted) {
      // No `turnId` exists yet, so there is nothing to interrupt. The `finally`
      // deletes the ephemeral thread, which is what ends the turn server-side.
      return { ok: false, aborted: true, detail: `${label} was aborted.` };
    }
    const turnResponse = turnOutcome.value;
    turnId = turnResponse.turn.id;
    if (earlyModelByTurn.has(turnId)) resolvedModel = earlyModelByTurn.get(turnId) ?? null;
    if (aborted) {
      requestInterrupt();
      return { ok: false, aborted: true, detail: `${label} was aborted.` };
    }
    const immediateText = extractLatestAgentMessageTextFromTurn(
      turnResponse.turn,
    );
    if (immediateText) {
      latestAgentMessageText = immediateText;
    }
    if (turnResponse.turn.status === "failed") {
      failureMessage =
        turnResponse.turn.error?.message ??
        "Codex App Server read-only turn failed.";
    }
    if (
      turnResponse.turn.status !== "completed" &&
      turnResponse.turn.status !== "failed"
    ) {
      await waitForCompletion;
    }

    if (aborted) {
      return {
        ok: false,
        aborted: true,
        usage: latestUsage,
        detail: `${label} was aborted.`,
      };
    }
    if (failureMessage) {
      return { ok: false, usage: latestUsage, detail: failureMessage };
    }
    keepThread = args.preserveSession === true;
    return {
      ok: true,
      text: latestAgentMessageText,
      ...(resolvedModel ? { model: resolvedModel } : {}),
      usage: latestUsage,
      nativeSessionId: threadId,
      sessionReused,
    };
  } catch (error) {
    if (aborted) {
      return { ok: false, aborted: true, detail: `${label} was aborted.` };
    }
    return {
      ok: false,
      detail:
        error instanceof Error
          ? error.message
          : "Codex App Server read-only turn failed.",
    };
  } finally {
    args.signal?.removeEventListener("abort", abort);
    unsubscribe?.();
    const cleanupTimeoutMs = Math.max(
      1,
      args.cleanupTimeoutMs ?? DEFAULT_CODEX_READ_ONLY_CLEANUP_TIMEOUT_MS,
    );
    if (interruptRequest) {
      await waitForCleanup({
        task: interruptRequest,
        timeoutMs: cleanupTimeoutMs,
      });
    }
    if (threadId && !keepThread) {
      await waitForCleanup({
        task: args
          .request("thread/delete", { threadId })
          .catch(() => undefined),
        timeoutMs: cleanupTimeoutMs,
      });
    }
  }
}
