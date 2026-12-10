import type { ProviderId, TurnRequestMeasurement } from "../../../src/lib/providers/provider.types";
import { STAVE_MCP_SCOPED_RETRIEVED_CONTEXT_SOURCE_IDS } from "../../../src/lib/task-context/current-task-awareness";
import { dedupeRetrievedContextForSession } from "../retrieved-context-dedup";
import {
  buildProviderTurnPromptWithHistoryReplay,
  filterPromptRetrievedContext,
  resolveProviderResumeSessionId,
} from "../../../src/lib/providers/provider-request-translators";
import { isAcpStaveLocalMcpServer } from "../../main/stave-local-mcp-manifest";
import {
  isAlwaysAllowedStaveLocalMcpTool,
  isNeverAutoApprovedStaveLocalMcpTool,
} from "../stave-local-mcp-approval";
import { createBoundedBridgeEventCollector } from "../provider-buffering";
import { resolveAcpApprovalAllowAlways } from "../approval-allow-always";
import { buildProviderFailureContinuationPrompt } from "../../../src/lib/providers/provider-error-recovery";
import { PROVIDER_STEER_ACK_TIMEOUT_MS } from "../../../src/lib/providers/steer-delivery";
import { resolveApprovalExpiresAt } from "../../../src/lib/approvals/approval-expiry";
import type {
  BridgeEvent,
  ProviderResponderResult,
  ProviderSteerResponder,
  ProviderPromptAcceptance,
  StreamTurnArgs,
} from "../types";
import { measureTurnRequest, withTurnRequestMeasurement } from "../turn-request-measurement";
import { AcpEventMapper } from "./acp-event-mapper";
import {
  AcpProtocolClient,
  AcpProtocolError,
  type AcpInboundRequestContext,
  type AcpInboundRequestHandler,
} from "./acp-protocol";
import {
  AcpRequestPermissionSchema,
  AcpConfigSelectGroupSchema,
  normalizeAcpPromptUsage,
} from "./acp-schemas";
import { deriveAcpToolPresentation } from "./acp-tool-naming";
import {
  buildAcpNativeImageBlocks,
  collectNativeImageInputs,
  withoutNativeInlineImageData,
} from "../native-image-input";
import {
  buildCursorAcpClientCapabilities,
  listCursorSessionParameterUpdates,
  resolveAdvertisedCursorModelId,
} from "../cursor/cursor-session-config";

/**
 * Cursor and Kiro share this snapshot. 512 KiB was still tripping the
 * truncation notice on ordinary turns; 2 MiB matches the retained budget
 * already used for a primary provider turn.
 */
const ACP_EVENT_RETAINED_BYTES_MAX = 2 * 1024 * 1024;
const ACP_EVENT_TAIL_BYTES = 16 * 1024;
const ACP_CANCEL_GRACE_MS = 2_000;
const ACP_APPROVAL_INPUT_MAX_CHARS = 16_000;

type ApprovalResponseArgs = {
  requestId: string;
  approved: boolean;
  reason?: string;
  /**
   * `always` asks the runtime to remember the decision beyond this call.
   *
   * Only meaningful together with `approved`, and only when the runtime
   * advertised an `allow_always` option; otherwise it degrades to `once` so a
   * missing option can never widen a decision.
   */
  scope?: "once" | "always";
};

type UserInputResponseArgs = {
  requestId: string;
  answers?: Record<string, string>;
  denied?: boolean;
};

type PendingPermission = {
  allowOptionId?: string;
  allowAlwaysOptionId?: string;
  rejectOptionId?: string;
  settle: (result: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
};

export interface AcpProviderExtensionRuntime {
  requestHandlers?: ReadonlyMap<string, AcpInboundRequestHandler>;
  onNotification?: (method: string, params: unknown) => boolean;
  respondApproval?: (
    args: ApprovalResponseArgs,
  ) => ProviderResponderResult | null;
  respondUserInput?: (
    args: UserInputResponseArgs,
  ) => ProviderResponderResult | null;
  cancelPending?: () => void;
  pendingApprovalRequestIds?: () => string[];
  pendingUserInputRequestIds?: () => string[];
}

/**
 * `auto-approve` answers every request with the agent's allow-once option
 * except Stave tools that answer another task's prompt, which always reach
 * the user. It is for agents whose CLI has no approval-autonomy flag.
 */
export type AcpPermissionPolicy = "interactive" | "auto-reject" | "auto-approve";

export interface AcpProviderRuntimeProfile {
  providerId: ProviderId;
  displayName: string;
  command: string;
  commandArgs: readonly string[];
  cwd: string;
  env: Record<string, string | undefined>;
  resumeSessionId?: string;
  requestedMode?: string;
  /** When false, a missing requested mode is skipped instead of failing the turn. */
  requestedModeRequired?: boolean;
  requestedModel: string;
  requestedEffort?: string;
  requestedFast?: boolean;
  /**
   * Cursor-only: ask the agent to advertise bare model ids plus separate
   * effort/fast config options instead of one encoded variant per combination.
   */
  parameterizedModelPicker?: boolean;
  /**
   * `auto-reject` rejects tool permissions immediately and `auto-approve`
   * allows them once; the default waits on UI approval.
   */
  permissionPolicy?: AcpPermissionPolicy;
  /**
   * Session config options applied in order, after the model unless
   * `beforeModel` is set (a mode switch can reset the model, so it goes
   * first). Each is set only when the session currently advertises that
   * option and value, because agents such as OpenCode advertise options like
   * `effort` per model.
   */
  sessionConfigOptions?: readonly {
    configId: string;
    value: string;
    beforeModel?: boolean;
    /** Fail the turn when the session does not advertise this option and value. */
    required?: boolean;
  }[];
  modelConfigId?: string;
  modelSetter?: "config-option" | "legacy-set-model";
  promptParameterName?: "prompt" | "content" | "prompt+content";
  /**
   * When true, register a mid-turn steer responder that calls `_session/steer`.
   * Cursor ACP does not implement that method; only Kiro primary turns set this.
   */
  supportsMidTurnSteering?: boolean;
  authenticationMethodId?: string;
  authenticationHelp: string;
  /**
   * Fail the ACP client when stderr already proves the agent transport is
   * dead, instead of waiting for `session/prompt` to time out or hang.
   */
  interpretStderr?: (accumulated: string, chunk: string) => Error | void;
  /** Rewrite a raw ACP failure into a user-facing stream error, or null. */
  interpretFailure?: (error: Error, stderr: string) => string | null;
  /**
   * Inspect an assistant text chunk. Return a user-facing transport failure
   * when the agent wrote a backend drop into the transcript instead of
   * stderr. `retryable` allows one same-session continuation.
   */
  interpretAgentText?: (text: string) => {
    message: string;
    retryable: boolean;
    visibleText?: string;
  } | null;
  decisionTimeoutMs: number;
  /** Distinguishes nested ACP requests from the primary process on one turn. */
  requestIdScope?: string;
  /** Client-supplied MCP servers connected for both new and resumed sessions. */
  mcpServers?: readonly unknown[];
  onSessionOpened?: () => void;
  createExtensionRuntime?: (args: {
    emit: (event: BridgeEvent) => void;
    createRequestId: (
      kind: string,
      context: AcpInboundRequestContext,
    ) => string;
    createDecisionTimer: (
      callback: () => void,
    ) => ReturnType<typeof setTimeout>;
  }) => AcpProviderExtensionRuntime;
}

export type AcpProviderStreamTurnArgs = StreamTurnArgs & ProviderPromptAcceptance & {
  /** Host-only policy hook, after the actual resume/new-session decision. */
  prepareTaskAgentPrompt?: (nativeSessionId: string, resumed: boolean) => string | null;
  acknowledgeTaskAgentPrompt?: () => void;
  onEvent?: (event: BridgeEvent) => void;
  registerAbort?: (aborter: () => void) => void;
  registerApprovalResponder?: (
    responder: (args: ApprovalResponseArgs) => ProviderResponderResult,
  ) => void;
  registerUserInputResponder?: (
    responder: (args: UserInputResponseArgs) => ProviderResponderResult,
  ) => void;
  registerSteerResponder?: (responder: ProviderSteerResponder) => void;
};

function listConfigOptionValues(
  option: NonNullable<
    Awaited<ReturnType<AcpProtocolClient["openSession"]>>["configOptions"]
  >[number],
) {
  const values: string[] = [];
  for (const item of option.options ?? []) {
    if (typeof item.value === "string") {
      values.push(item.value);
    } else {
      const group = AcpConfigSelectGroupSchema.safeParse(item);
      if (group.success) values.push(...group.data.options.map((nested) => nested.value));
    }
  }
  return values;
}

function shouldAppendAuthenticationHelp(message: string) {
  if (
    /PING timed out|RetriableError|NGHTTP2|resource_exhausted|keepalive|line limit|timed out after/i.test(
      message,
    )
  ) {
    return false;
  }
  return /not authenticated|authentication|login expired|agent login/i.test(
    message,
  );
}

function serializeApprovalInput(input: unknown) {
  try {
    const value = typeof input === "string" ? input : JSON.stringify(input);
    if (!value) {
      return undefined;
    }
    return value.length > ACP_APPROVAL_INPUT_MAX_CHARS
      ? `${value.slice(0, ACP_APPROVAL_INPUT_MAX_CHARS)}\n…`
      : value;
  } catch {
    return "[Input could not be serialized]";
  }
}

function pendingRequestIds(args: {
  permissions: Map<string, PendingPermission>;
  extensions: AcpProviderExtensionRuntime;
}) {
  return [
    ...args.permissions.keys(),
    ...(args.extensions.pendingApprovalRequestIds?.() ?? []),
  ];
}

/**
 * Run one disposable ACP provider process for an interactive primary turn.
 * Provider profiles supply executable, authentication, and extension policy;
 * this function owns the shared process, session, approval, model, and cleanup
 * lifecycle.
 */
export async function streamAcpProviderTurn(args: {
  turn: AcpProviderStreamTurnArgs;
  profile: AcpProviderRuntimeProfile;
}): Promise<BridgeEvent[]> {
  const { turn, profile } = args;
  const collector = createBoundedBridgeEventCollector({
    maxBytes: ACP_EVENT_RETAINED_BYTES_MAX,
    reserveTailBytes: ACP_EVENT_TAIL_BYTES,
  });
  let emittedOverflow = false;
  let emittedDone = false;
  const emit = (event: BridgeEvent) => {
    if (event.type === "done") {
      if (emittedDone) {
        return;
      }
      emittedDone = true;
      collector.appendTail(event);
    } else if (!collector.append(event) && !emittedOverflow) {
      emittedOverflow = true;
      const warning: BridgeEvent = {
        type: "error",
        message: `${profile.displayName} turn replay was truncated because retained output exceeded the bounded snapshot limit.`,
        recoverable: true,
      };
      collector.appendTail(warning);
      turn.onEvent?.(warning);
    }
    turn.onEvent?.(event);
  };

  const createDecisionTimer = (callback: () => void) => {
    const timer = setTimeout(callback, profile.decisionTimeoutMs);
    timer.unref?.();
    return timer;
  };
  const createRequestId = (kind: string, context: AcpInboundRequestContext) =>
    [
      profile.providerId,
      profile.requestIdScope?.trim(),
      kind,
      String(context.id),
    ]
      .filter(Boolean)
      .join(":");
  const pendingPermissions = new Map<string, PendingPermission>();
  const settlePermission = (id: string, outcome: unknown) => {
    const pending = pendingPermissions.get(id);
    if (!pending) {
      return false;
    }
    pendingPermissions.delete(id);
    clearTimeout(pending.timer);
    pending.settle(outcome);
    return true;
  };
  const extensionRuntime =
    profile.createExtensionRuntime?.({
      emit,
      createRequestId,
      createDecisionTimer,
    }) ?? {};

  const permissionHandler: AcpInboundRequestHandler = async (
    params,
    context,
  ) => {
    const parsed = AcpRequestPermissionSchema.safeParse(params);
    if (!parsed.success) {
      throw new AcpProtocolError("Invalid ACP permission request.");
    }
    const id = createRequestId("permission", context);
    // Select by `kind`, never by `optionId`. `kind` is the protocol enum, while
    // `optionId` is agent-defined free text and genuinely differs per runtime:
    // Cursor advertises `allow-once`/`reject-once` and Kiro advertises
    // `allow_once`/`reject_once`. Matching the id made every Kiro approval
    // unanswerable, so the turn stalled until the decision timer rejected it.
    const allowOption = parsed.data.options.find(
      (option) => option.kind === "allow_once",
    );
    const rejectOption = parsed.data.options.find(
      (option) => option.kind === "reject_once",
    );
    if (profile.permissionPolicy === "auto-reject") {
      if (rejectOption) {
        return {
          outcome: {
            outcome: "selected",
            optionId: rejectOption.optionId,
          },
        };
      }
      return { outcome: { outcome: "cancelled" } };
    }
    /* Same split as the trace mapper: the canonical name titles the approval
       row, and the agent's prose title stays in the description instead of
       becoming an oversized "Approval: cd /long/path && …" header. */
    const presentation = deriveAcpToolPresentation({
      title: parsed.data.toolCall.title,
      kind: parsed.data.toolCall.kind,
      rawInput: parsed.data.toolCall.rawInput,
    });
    const requestToolNames = [
      parsed.data.toolCall.title,
      presentation.toolName,
    ].filter((name): name is string => Boolean(name));
    if (
      profile.permissionPolicy === "auto-approve" &&
      allowOption &&
      !requestToolNames.some(isNeverAutoApprovedStaveLocalMcpTool)
    ) {
      return {
        outcome: {
          outcome: "selected",
          optionId: allowOption.optionId,
        },
      };
    }
    if (
      allowOption &&
      requestToolNames.some(isAlwaysAllowedStaveLocalMcpTool)
    ) {
      return {
        outcome: {
          outcome: "selected",
          optionId: allowOption.optionId,
        },
      };
    }
    // Cursor and Kiro both advertise `allow_always`, and Cursor persists the
    // choice as a rule in its own permissions allowlist, so later turns stop
    // asking. Surfacing it is what lets an approval be answered once instead of
    // every turn; without it the allowlist stays empty forever.
    const allowAlwaysOption = parsed.data.options.find(
      (option) => option.kind === "allow_always",
    );
    const input = serializeApprovalInput(presentation.input);
    return await new Promise<unknown>((resolve, reject) => {
      // The card says when this timer denies an unanswered request.
      const expiresAt = resolveApprovalExpiresAt({ timeoutMs: profile.decisionTimeoutMs });
      const timer = createDecisionTimer(() => {
        if (rejectOption) {
          settlePermission(id, {
            outcome: {
              outcome: "selected",
              optionId: rejectOption.optionId,
            },
          });
        } else {
          settlePermission(id, { outcome: { outcome: "cancelled" } });
        }
      });
      pendingPermissions.set(id, {
        allowOptionId: allowOption?.optionId,
        allowAlwaysOptionId: allowAlwaysOption?.optionId,
        rejectOptionId: rejectOption?.optionId,
        settle: resolve,
        timer,
      });
      context.signal.addEventListener(
        "abort",
        () => settlePermission(id, { outcome: { outcome: "cancelled" } }),
        { once: true },
      );
      // Register first, then announce. `emit` is synchronous all the way to
      // whoever is listening, so a caller that answers inside that call — a
      // test harness, or an auto-approver — reached the responder before this
      // entry existed and got `unknown-request` for a request that was
      // genuinely in flight.
      try {
        emit({
          type: "approval",
          toolName: presentation.toolName,
          requestId: id,
          description:
            parsed.data.toolCall.title?.trim() ||
            `${profile.displayName} requests permission.`,
          ...(input ? { input } : {}),
          ...resolveAcpApprovalAllowAlways({
            nativeAllowAlways: Boolean(allowAlwaysOption),
            toolName: presentation.toolName,
            input,
          }),
          ...(expiresAt ? { expiresAt } : {}),
        });
      } catch (error) {
        // Nothing can answer an approval nobody was told about, so drop the
        // registration instead of leaving it to time out the turn.
        pendingPermissions.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  };
  const requestHandlers = new Map<string, AcpInboundRequestHandler>([
    ["session/request_permission", permissionHandler],
    ...(extensionRuntime.requestHandlers ?? new Map()).entries(),
  ]);
  const mapper = new AcpEventMapper({
    onDiagnostic: (message) =>
      console.warn(`[acp:${profile.providerId}] ${message}`),
  });
  let activeSessionId = "";
  let abortRequested = false;
  let cancelFallback: ReturnType<typeof setTimeout> | null = null;
  // ACP v1 `session/load` MUST replay the prior conversation as
  // `session/update` notifications before answering. Each Cursor/Kiro turn
  // is a disposable process that reloads the native session, and Stave
  // already persisted that transcript on the earlier turn. Accepting the
  // replay here would append the previous turn onto this one.
  let acceptLiveSessionUpdates = false;
  type AgentTextTransportFailure = { message: string; retryable: boolean };
  // Assigned only inside the onNotification closure below, which TypeScript's
  // control-flow analysis does not treat as reachable. Read through this typed
  // accessor so access sites see the declared type instead of a narrowed null.
  let agentTextTransportFailureState: AgentTextTransportFailure | null = null;
  const readAgentTextTransportFailure = (): AgentTextTransportFailure | null =>
    agentTextTransportFailureState;
  const client = new AcpProtocolClient({
    command: profile.command,
    args: profile.commandArgs,
    cwd: profile.cwd,
    env: profile.env,
    requestHandlers,
    interpretStderr: profile.interpretStderr,
    onNotification: (method, params) => {
      const isSessionUpdate =
        method === "session/update" || method === "session/notification";
      if (isSessionUpdate) {
        if (acceptLiveSessionUpdates) {
          for (const event of mapper.mapNotification(params)) {
            if (event.type === "text" && profile.interpretAgentText) {
              const failure = profile.interpretAgentText(event.text);
              if (failure) {
                agentTextTransportFailureState = failure;
                const visibleText = failure.visibleText?.trimEnd() ?? "";
                if (visibleText) {
                  emit({ ...event, text: visibleText });
                }
                emit({
                  type: "error",
                  message: `${profile.displayName} provider stream failed: ${failure.message}`,
                  recoverable: true,
                });
                continue;
              }
            }
            emit(event);
          }
        }
        return true;
      }
      // Namespaced notifications are only dropped inside the `session/load`
      // replay window, where they describe the previous turn. Outside it they
      // must keep flowing: MCP startup reports arrive while `session/new` is
      // still in flight, before live session updates are accepted.
      if (client.replayingSession) {
        return true;
      }
      return extensionRuntime.onNotification?.(method, params) ?? false;
    },
  });

  const settleAllCancelled = () => {
    for (const id of [...pendingPermissions.keys()]) {
      settlePermission(id, { outcome: { outcome: "cancelled" } });
    }
    extensionRuntime.cancelPending?.();
  };
  const abort = () => {
    if (abortRequested) {
      return;
    }
    abortRequested = true;
    settleAllCancelled();
    if (activeSessionId) {
      void client.cancel(activeSessionId).catch(() => {});
    }
    cancelFallback = setTimeout(() => {
      client.close(`${profile.displayName} ACP cancellation timed out.`);
    }, ACP_CANCEL_GRACE_MS);
    cancelFallback.unref?.();
  };
  turn.registerAbort?.(abort);
  turn.registerApprovalResponder?.((response) => {
    const permission = pendingPermissions.get(response.requestId);
    if (permission) {
      // `allowAlwaysOptionId` is only reached when the caller asked for it and
      // the runtime advertised it. Falling back to allow-once keeps a missing
      // option from silently downgrading into "no decision at all", while never
      // letting it widen one.
      const optionId = response.approved
        ? ((response.scope === "always"
            ? permission.allowAlwaysOptionId
            : undefined) ?? permission.allowOptionId)
        : permission.rejectOptionId;
      if (!optionId) {
        emit({
          type: "error",
          message: response.approved
            ? `${profile.displayName} did not advertise the required allow-once permission option; the request was rejected safely.`
            : `${profile.displayName} did not advertise the required reject-once permission option; the request was cancelled safely.`,
          recoverable: true,
        });
        settlePermission(
          response.requestId,
          permission.rejectOptionId
            ? {
                outcome: {
                  outcome: "selected",
                  optionId: permission.rejectOptionId,
                },
              }
            : { outcome: { outcome: "cancelled" } },
        );
      } else {
        settlePermission(response.requestId, {
          outcome: { outcome: "selected", optionId },
        });
      }
      return { ok: true };
    }
    const extensionResult = extensionRuntime.respondApproval?.(response);
    if (extensionResult) {
      return extensionResult;
    }
    return {
      ok: false,
      reason: "unknown-request",
      pendingRequestIds: pendingRequestIds({
        permissions: pendingPermissions,
        extensions: extensionRuntime,
      }),
    };
  });
  turn.registerUserInputResponder?.((response) => {
    const extensionResult = extensionRuntime.respondUserInput?.(response);
    if (extensionResult) {
      return extensionResult;
    }
    return {
      ok: false,
      reason: "unknown-request",
      pendingRequestIds: extensionRuntime.pendingUserInputRequestIds?.() ?? [],
    };
  });

  try {
    const initialized = await client.initialize({
      clientName: "Stave",
      clientVersion: process.env.npm_package_version ?? "0.0.0",
      clientCapabilities: profile.parameterizedModelPicker
        ? buildCursorAcpClientCapabilities({
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          })
        : {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
    });
    if (profile.authenticationMethodId) {
      if (
        !initialized.authMethods?.some(
          (method) => method.id === profile.authenticationMethodId,
        )
      ) {
        throw new AcpProtocolError(
          `${profile.displayName} did not advertise ${profile.authenticationMethodId} authentication.`,
        );
      }
      await client.authenticate(profile.authenticationMethodId);
    }
    if (abortRequested) {
      throw new AcpProtocolError(
        `${profile.displayName} turn cancelled before session setup.`,
      );
    }

    const requestedResumeSessionId = resolveProviderResumeSessionId({
      conversation: turn.conversation,
      fallbackResumeId: profile.resumeSessionId,
    });
    let session;
    try {
      session = await client.openSession({
        cwd: profile.cwd,
        resumeSessionId: requestedResumeSessionId,
        mcpServers: profile.mcpServers,
      });
    } catch (error) {
      if (!requestedResumeSessionId || abortRequested) {
        throw error;
      }
      emit({
        type: "error",
        message: `${profile.displayName} could not resume the saved session. A fresh session was started with the available conversation history.`,
        recoverable: true,
      });
      session = await client.openSession({
        cwd: profile.cwd,
        mcpServers: profile.mcpServers,
      });
    }
    profile.onSessionOpened?.();
    activeSessionId = session.sessionId;
    acceptLiveSessionUpdates = true;
    emit({
      type: "provider_session",
      providerId: profile.providerId,
      nativeSessionId: session.sessionId,
    });
    mapper.setConfigOptions(session.configOptions);

    if (profile.requestedMode) {
      const availableModeIds = new Set(
        session.modes?.availableModes.map((mode) => mode.id) ?? [],
      );
      if (!availableModeIds.has(profile.requestedMode)) {
        if (profile.requestedModeRequired !== false) {
          throw new AcpProtocolError(
            `${profile.displayName} session did not advertise the requested ${profile.requestedMode} mode.`,
          );
        }
      } else {
        mapper.setExpectedMode(profile.requestedMode);
        if (session.modes?.currentModeId !== profile.requestedMode) {
          await client.setMode({
            sessionId: session.sessionId,
            modeId: profile.requestedMode,
          });
        }
      }
    }

    const applySessionConfigOptions = async (beforeModel: boolean) => {
      for (const option of profile.sessionConfigOptions ?? []) {
        if (Boolean(option.beforeModel) !== beforeModel) {
          continue;
        }
        const advertised = mapper
          .getConfigOptions()
          .find((candidate) => candidate.id === option.configId);
        const offered =
          advertised !== undefined &&
          (advertised.currentValue === option.value ||
            listConfigOptionValues(advertised).includes(option.value));
        if (!offered) {
          if (option.required) {
            throw new AcpProtocolError(
              `${profile.displayName} session did not offer ${option.configId} "${option.value}", which this turn requires.`,
            );
          }
          continue;
        }
        if (advertised.currentValue === option.value) {
          continue;
        }
        const result = await client.setConfigOption({
          sessionId: session.sessionId,
          configId: option.configId,
          value: option.value,
        });
        if (result.configOptions) {
          mapper.setConfigOptions(result.configOptions);
        }
      }
    };
    await applySessionConfigOptions(true);

    const modelConfig = mapper
      .getConfigOptions()
      .find((option) => option.id === (profile.modelConfigId ?? "model"));
    let resolvedModel =
      typeof modelConfig?.currentValue === "string"
        ? modelConfig.currentValue
        : "auto";
    const advertisedModels = modelConfig
      ? listConfigOptionValues(modelConfig)
      : [];
    const requestedModelId =
      profile.parameterizedModelPicker && advertisedModels.length > 0
        ? (resolveAdvertisedCursorModelId({
            requestedModel: profile.requestedModel,
            advertised: advertisedModels,
          }) ?? profile.requestedModel)
        : profile.requestedModel;
    if (profile.requestedModel !== "auto") {
      if (profile.modelSetter === "legacy-set-model" && !modelConfig) {
        await client.setModel({
          sessionId: session.sessionId,
          modelId: requestedModelId,
        });
        resolvedModel = requestedModelId;
      } else if (modelConfig && advertisedModels.includes(requestedModelId)) {
        const result = await client.setConfigOption({
          sessionId: session.sessionId,
          configId: profile.modelConfigId ?? "model",
          value: requestedModelId,
        });
        if (result.configOptions) {
          mapper.setConfigOptions(result.configOptions);
        }
        resolvedModel = requestedModelId;
      } else {
        emit({
          type: "error",
          message: `${profile.displayName} did not advertise the requested model ${profile.requestedModel}; using ${resolvedModel}.`,
          recoverable: true,
        });
      }
    }
    if (profile.parameterizedModelPicker) {
      for (const update of listCursorSessionParameterUpdates({
        configOptions: mapper.getConfigOptions(),
        ...(profile.requestedEffort
          ? { effort: profile.requestedEffort }
          : {}),
        ...(profile.requestedFast !== undefined
          ? { fastMode: profile.requestedFast }
          : {}),
      })) {
        const result = await client.setConfigOption({
          sessionId: session.sessionId,
          configId: update.configId,
          value: update.value,
        });
        if (result.configOptions) {
          mapper.setConfigOptions(result.configOptions);
        }
      }
    }
    await applySessionConfigOptions(false);
    emit({
      type: "model_resolved",
      resolvedProviderId: profile.providerId,
      resolvedModel,
    });
    if (abortRequested) {
      throw new AcpProtocolError(
        `${profile.displayName} turn cancelled before prompting.`,
      );
    }

    const supportsNativeImages =
      initialized.agentCapabilities.promptCapabilities?.image === true;
    const nativeImageCollection = collectNativeImageInputs({
      cwd: profile.cwd,
      conversation: turn.conversation,
    });
    const nativeImages = supportsNativeImages
      ? await buildAcpNativeImageBlocks({
          inputs: nativeImageCollection.inputs,
        })
      : {
          blocks: [],
          acceptedInputs: [],
          failedLocalImageCount: 0,
          skippedOversizedImageCount: 0,
        };
    if (nativeImages.failedLocalImageCount > 0) {
      emit({
        type: "error",
        message: `${profile.displayName} could not read ${nativeImages.failedLocalImageCount} local image attachment${nativeImages.failedLocalImageCount === 1 ? "" : "s"}.`,
        recoverable: true,
      });
    }
    if (nativeImages.skippedOversizedImageCount > 0) {
      emit({
        type: "error",
        message: `${profile.displayName} skipped native transfer for ${nativeImages.skippedOversizedImageCount} oversized image attachment${nativeImages.skippedOversizedImageCount === 1 ? "" : "s"} and retained the text or path fallback.`,
        recoverable: true,
      });
    }
    const conversationForPrompt = supportsNativeImages
      ? withoutNativeInlineImageData({
          conversation: turn.conversation,
          inputs: nativeImages.acceptedInputs,
        })
      : turn.conversation;
    const hasEmbeddedStaveLocalMcp = (profile.mcpServers ?? []).some(
      isAcpStaveLocalMcpServer,
    );
    const filteredPromptConversation = conversationForPrompt
      ? filterPromptRetrievedContext({
          conversation: conversationForPrompt,
          excludedSourceIds: hasEmbeddedStaveLocalMcp
            ? []
            : [...STAVE_MCP_SCOPED_RETRIEVED_CONTEXT_SOURCE_IDS],
        })
      : conversationForPrompt;
    // Same collapse the managed runtimes apply: a block the resumed session
    // already holds byte-for-byte becomes a one-line pointer. Committed only
    // after the agent accepted the prompt.
    const retrievedContextDedup = dedupeRetrievedContextForSession({
      conversation: filteredPromptConversation,
      activeResumeSessionId: session.resumed ? session.sessionId : null,
    });
    const agentPrefix = turn.prepareTaskAgentPrompt?.(session.sessionId, session.resumed);
    const conversation = retrievedContextDedup.conversation;
    const promptConversation = agentPrefix && conversation ? {
      ...conversation,
      input: {
        ...conversation.input,
        content: `${agentPrefix}\n\n---\n\n${conversation.input.content}`,
        parts: [{ type: "text" as const, text: `${agentPrefix}\n\n---` }, ...conversation.input.parts],
      },
    } : conversation;
    const { prompt, historyReplay } = buildProviderTurnPromptWithHistoryReplay({
      providerId: profile.providerId,
      prompt: agentPrefix ? `${agentPrefix}\n\n---\n\n${turn.prompt}` : turn.prompt,
      conversation: promptConversation,
      activeResumeSessionId: session.resumed ? session.sessionId : null,
      includeImageData:
        !supportsNativeImages ||
        nativeImageCollection.unresolvedInlineImageCount > 0 ||
        nativeImages.skippedOversizedImageCount > 0,
    });
    // Recorded on this turn's usage; it reads the request, never changes it.
    let turnRequest: TurnRequestMeasurement | undefined = measureTurnRequest({
      resumed: Boolean(session.resumed),
      historyReplay,
    });
    let promptInFlight = false;
    if (profile.supportsMidTurnSteering) {
      turn.registerSteerResponder?.(async ({ text }) => {
        if (!promptInFlight || abortRequested || !text.trim()) {
          return {
            ok: false,
            reason: "turn-not-steerable",
            pendingRequestIds: [],
          };
        }
        try {
          await client.steer({
            sessionId: session.sessionId,
            prompt: [{ type: "text", text }],
            timeoutMs: PROVIDER_STEER_ACK_TIMEOUT_MS,
          });
          return { ok: true };
        } catch (error) {
          console.warn("[acp-provider-runtime] _session/steer rejected", {
            providerId: profile.providerId,
            error: error instanceof Error ? error.message : String(error),
          });
          return {
            ok: false,
            reason: "turn-not-steerable",
            pendingRequestIds: [],
          };
        }
      });
    }
    promptInFlight = true;
    let result;
    try {
      result = await client.prompt({
        sessionId: session.sessionId,
        prompt: [{ type: "text", text: prompt }, ...nativeImages.blocks.map((block) => ({ ...block }))],
        legacyContentPrompt: [{ type: "text", text: prompt }],
        parameterName: profile.promptParameterName,
      });
      if (
        readAgentTextTransportFailure()?.retryable &&
        !abortRequested
      ) {
        const continuation = buildProviderFailureContinuationPrompt();
        agentTextTransportFailureState = null;
        // The usage below then belongs to the continuation, not the measured request.
        turnRequest = undefined;
        result = await client.prompt({
          sessionId: session.sessionId,
          prompt: [{ type: "text", text: continuation }],
          legacyContentPrompt: [{ type: "text", text: continuation }],
          parameterName: profile.promptParameterName,
        });
      }
    } finally {
      promptInFlight = false;
    }
    retrievedContextDedup.commit();
    turn.onPromptAccepted?.();
    if (!abortRequested) turn.acknowledgeTaskAgentPrompt?.();
    const promptUsage =
      normalizeAcpPromptUsage(result.usage) ??
      normalizeAcpPromptUsage(result._meta?.usage);
    if (promptUsage) {
      emit(withTurnRequestMeasurement({ type: "usage", ...promptUsage }, turnRequest));
    }
    if (cancelFallback) {
      clearTimeout(cancelFallback);
      cancelFallback = null;
    }
    emit({
      type: "done",
      stop_reason:
        abortRequested || result.stopReason === "cancelled"
          ? "user_abort"
          : readAgentTextTransportFailure()
            ? "runtime_failure"
            : result.stopReason,
    });
  } catch (error) {
    if (cancelFallback) {
      clearTimeout(cancelFallback);
      cancelFallback = null;
    }
    if (abortRequested) {
      emit({ type: "done", stop_reason: "user_abort" });
    } else {
      const rawMessage =
        error instanceof Error ? error.message : String(error);
      const interpreted = profile.interpretFailure?.(
        error instanceof Error ? error : new Error(rawMessage),
        client.stderr,
      );
      const fallbackMessage = shouldAppendAuthenticationHelp(rawMessage)
        ? `${profile.displayName} provider stream failed: ${rawMessage}. ${profile.authenticationHelp}`
        : `${profile.displayName} provider stream failed: ${rawMessage}`;
      emit({
        type: "error",
        message: interpreted
          ? `${profile.displayName} provider stream failed: ${interpreted}`
          : fallbackMessage,
        recoverable: true,
      });
      emit({ type: "done", stop_reason: "runtime_failure" });
    }
  } finally {
    settleAllCancelled();
    client.close();
  }
  return collector.events;
}
