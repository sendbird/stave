import type { BackgroundTaskEvent } from "../../src/lib/providers/background-tasks";
import type { ProviderLiveTurns } from "../../src/lib/providers/live-turns";
import type { McpAppViewReference } from "../../src/lib/mcp-app/mcp-app-view";
import type { ApprovalResolvedEvent, ApprovalRisk } from "../../src/lib/approvals/approval-resolution";
import type { CodexApprovalsAppliedEvent } from "../../src/lib/providers/codex-runtime-options";
import type { AgentTurnProvenance } from "../../src/lib/agents/turn-provenance";
import type { ModelExecution } from "../../src/lib/providers/model-execution";
import type { StaveTurnGrants } from "./stave-turn-grants";
import type { TurnPolicy } from "../../src/lib/policy/turn-policy";
import type { AgentRunStageIdentity } from "../../src/lib/agent-runs/domain";
import type {
  CanonicalConversationRequest,
  ProviderAvailabilityResponse,
  ProviderDecisionFailureReason,
  ProviderDecisionResponse,
  ProviderGoalSnapshot,
  ProviderRuntimeOptions,
  ProviderSteerTurnRequest,
  ProviderSteerTurnResponse,
  TurnRequestMeasurement,
} from "../../src/lib/providers/provider.types";
import type { TurnModelInfo, UserInputQuestion } from "../../src/types/chat";
import type {
  ConnectedToolStatusRequest,
  ConnectedToolStatusResponse,
} from "../../src/lib/providers/connected-tool-status";

export type ProviderId = "claude-code" | "codex" | "cursor" | "kiro" | "opencode";
export type ManagedExecutionProviderId = Exclude<
  ProviderId,
  "cursor" | "kiro" | "opencode"
>;

export interface ProviderSlashCommand {
  name: string;
  command: string;
  description: string;
  argumentHint?: string;
}

export interface ProviderCommandCatalogResult {
  ok: boolean;
  supported: boolean;
  commands: ProviderSlashCommand[];
  detail: string;
}

export interface StreamTurnArgs {
  /** Host-only ordering; never accepted from renderer IPC. */
  admissionPriority?: "user" | "automatic";
  admissionOwner?: "host-task";
  /** Minted inside the host runtime; excluded from renderer IPC and prompts. */
  staveTurnGrants?: StaveTurnGrants;
  turnId?: string;
  executionPolicy?: "secondary-read-only";
  /**
   * Host-owned capability for one unattended automation turn. This is never part
   * of the renderer IPC schema or persisted runtime options.
   */
  unattendedAutomation?: {
    authorizationToken: string;
  };
  /**
   * Set only by the agent run supervisor. The runtime mints an agent run grant for
   * this stage attempt so the turn can report it. Host-owned like the grants
   * above: never part of the renderer IPC schema.
   */
  agentRunStage?: AgentRunStageIdentity;
  /**
   * The task is driven by another task (a delegated run or a Local MCP
   * caller), not by the user. Host-owned, set with `agentRunStage`: a run's
   * native question outlives its turn for the user only on a run the user owns.
   */
  managedTask?: boolean;
  /**
   * Start a new provider conversation: neither the conversation's stored
   * session nor the runtime's cached one for the turn's account is resumed.
   * Host-owned: set only for an Agent run's turn after an account-pool switch.
   */
  freshSession?: boolean;
  /**
   * Resolved once by the host turn entry (`runProviderTurn`) for every turn
   * that reaches a provider. Host-owned like the grants above: any value a
   * caller supplies is replaced there.
   */
  turnPolicy?: TurnPolicy;
  providerId: ProviderId;
  prompt: string;
  conversation?: CanonicalConversationRequest;
  taskId?: string;
  workspaceId?: string;
  cwd?: string;
  runtimeOptions?: ProviderRuntimeOptions;
  /**
   * The subagent answers this turn's context carries for its task. The host
   * records them as delivered once the provider accepts the turn's prompt
   * (`ProviderPromptAcceptance`), and never passes them to one.
   */
  subagentAnswers?: import("../../src/lib/runs/delegated-task-answers").DelegatedTaskAnswerRef[];
}

/**
 * Host-only hook a provider adapter calls once, at the point its provider has
 * accepted the turn's prompt (the same point it commits retrieved-context
 * dedup). Never called for a turn refused or failed before that point.
 */
export interface ProviderPromptAcceptance {
  onPromptAccepted?: () => void;
}

/**
 * Result returned by the provider-runtime approval/user-input responders.
 *
 * We used to return a plain `boolean`, but that made it impossible for the
 * caller to tell the user *why* delivery failed — which matters when the
 * approve/revise buttons on the plan viewer hang waiting for a responder that
 * never fires. Returning `pendingRequestIds` on failure lets `runtime.ts`
 * include that snapshot in the IPC response and in the bridge warning event
 * surfaced to the renderer, so stale request IDs become diagnosable instead
 * of triggering a silent UI lock.
 */
export type ProviderResponderResult =
  | { ok: true }
  | { ok: false; reason: ProviderDecisionFailureReason | "turn-not-steerable"; pendingRequestIds: string[] };

export type ProviderSteerResponder = (args: {
  text: string;
  clientMessageId?: string;
}) => Promise<ProviderResponderResult>;

export type BridgeEvent =
  | BackgroundTaskEvent
  | { type: "agent_provenance"; provenance: AgentTurnProvenance }
  | { type: "thinking"; text: string; isStreaming?: boolean }
  | { type: "text"; text: string; segmentId?: string }
  | {
      type: "provider_session";
      accountProfileId?: string;
      providerId: ProviderId;
      nativeSessionId: string;
    }
  | {
      type: "provider_turn";
      accountProfileId?: string;
      providerId: ProviderId;
      nativeSessionId: string;
      nativeTurnId: string;
    }
  | {
      type: "goal_status";
      providerId: "codex";
      goal: ProviderGoalSnapshot | null;
    }
  | {
      type: "usage";
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens?: number;
      cacheCreationTokens?: number;
      thoughtTokens?: number;
      totalCostUsd?: number;
      ttftMs?: number;
      turnRequest?: TurnRequestMeasurement;
    }
  | {
      type: "context_usage";
      /** Absent when the provider only reports a percentage (e.g. Kiro). */
      usedTokens?: number;
      sizeTokens?: number;
      /** 0-100. Reported directly by providers that hide the window size. */
      usedPercent?: number;
      costAmount?: number;
      /** ISO currency code, or a provider-native unit such as "credits". */
      costCurrency?: string;
    }
  | {
      type: "delegated_usage";
      executionId: string;
      role: "advisor" | "worker";
      providerId: ProviderId;
      model: string;
      inputTokens?: number;
      outputTokens?: number;
      cacheReadTokens?: number;
      cacheCreationTokens?: number;
      thoughtTokens?: number;
      contextUsedTokens?: number;
      contextWindowTokens?: number;
      contextUsedPercent?: number;
      contextCostAmount?: number;
      contextCostCurrency?: string;
      totalCostUsd?: number;
      sessionReused?: boolean;
    }
  | { type: "prompt_suggestions"; suggestions: string[] }
  | {
      type: "history_boundary";
      accountProfileId?: string;
      providerId: ProviderId;
      boundaryKind: "thread" | "turn" | "message";
      nativeId: string;
      targetRole: "user" | "assistant";
    }
  | {
      type: "permission_denial";
      toolName: string;
      message: string;
      reasonType?: string;
      reason?: string;
    }
  | {
      type: "hook_activity";
      hookId: string;
      hookName: string;
      hookEvent: string;
      /**
       * Where the handler was declared, when the provider reports it (Codex
       * names the hooks file; Claude does not). Kept out of `hookName` so the
       * activity shelf can title a row from the normalized event and show the
       * provider's own identifiers as separate, clearly provider-specific
       * detail.
       */
      hookSource?: string;
      status: "running" | "completed" | "failed" | "cancelled" | "blocked";
    }
  | {
      type: "tool";
      toolUseId?: string;
      toolName: string;
      input: string;
      output?: string;
      state:
        | "input-streaming"
        | "input-available"
        | "output-available"
        | "output-error";
      /**
       * Provider-owned identity of the agent this event is *about* — the agent
       * a delegating call spawned (Codex's child `agentThreadId`). The work
       * graph keys nodes off this rather than off `toolUseId`, because a
       * tool-use id names one call while an agent id names the worker that
       * outlives it.
       *
       * Distinct from `ownerAgentId`, and the two must never be merged: this
       * one points *down* to a spawned worker, that one points *up* to the
       * worker we are already inside. Collapsing them inverts an edge.
       */
      agentId?: string;
      /**
       * Provider-owned identity of the agent that *emitted* this event, when
       * the activity happened inside a subagent rather than the main loop
       * (Claude's hook `agent_id`). Absent means the main loop.
       */
      ownerAgentId?: string;
      /**
       * The tool call this one ran *inside*, when the provider reports nesting
       * (Claude's `parent_tool_use_id`). Absent means top level; it never means
       * "unknown parent" — the graph leaves such nodes attached to the turn.
       */
      parentToolUseId?: string;
      /**
       * When the runtime first saw this call, in epoch ms, carried unchanged on
       * every later event for the same `toolUseId`. Stamped by the runtime as
       * events arrive (`tool-timing.ts`), so a replayed or late-processed
       * event keeps the time the call actually started. Absent means the
       * start was not observed, never "now".
       */
      startedAt?: number;
      /** When the call was first seen finished, on a terminal `state`. */
      completedAt?: number;
    }
  | {
      type: "tool_result";
      tool_use_id: string;
      output: string;
      isError?: boolean;
      isPartial?: boolean;
      /**
       * When the runtime first saw the call finished, in epoch ms (see
       * `tool.startedAt`). Absent on partial results and when not observed.
       */
      completedAt?: number;
      exitCode?: number | null;
      /** The MCP App view this call produced; see `src/lib/mcp-app`. */
      mcpAppView?: McpAppViewReference;
    }
  | {
      type: "diff";
      filePath: string;
      oldContent: string;
      newContent: string;
      status?: "pending" | "accepted" | "rejected";
    }
  | {
      type: "approval";
      toolName: string;
      requestId: string;
      description: string;
      input?: string;
      /**
       * An "Always allow" answer is honored on later calls, so every surface
       * offers it. Either the provider keeps the rule itself (ACP runtimes
       * that advertise `allow_always`), or Stave keeps it in the user's
       * trusted tools and the runtime answers matching calls from that list
       * (Claude, Codex; see `trustedToolEntry`).
       */
      supportsAllowAlways?: boolean;
      /**
       * The trusted-tools entry an "Always allow" answer adds, exactly as the
       * runtime matches it on later calls. Set only with `supportsAllowAlways`
       * by runtimes that answer from Stave's trusted tools; absent where the
       * provider keeps the rule.
       */
      trustedToolEntry?: string;
      /** See `ApprovalRisk`: set only when the request itself says so. */
      risk?: ApprovalRisk;
      /**
       * See `tool.ownerAgentId`: the subagent whose work is stopped until this
       * is answered. Absent means the main loop asked.
       */
      ownerAgentId?: string;
      /**
       * ISO time the runtime denies the request if nobody answers, from the
       * auto-decline timer it started as it raised the request (see
       * `resolveApprovalExpiresAt`). Absent when no timer runs.
       */
      expiresAt?: string;
    }
  /** A request decided without a person; see `ApprovalResolvedEvent`. */
  | ApprovalResolvedEvent
  /** The approvals a Codex turn runs with after the runtime's checks; see `CodexApprovalsAppliedEvent`. */
  | CodexApprovalsAppliedEvent
  | {
      type: "user_input";
      /** Async messages remain answerable after their emitting turn ends. */
      delivery?: "async";
      toolName: string;
      requestId: string;
      questions: UserInputQuestion[];
      /** See `approval.ownerAgentId`. */
      ownerAgentId?: string;
    }
  | {
      type: "tool_progress";
      toolUseId: string;
      toolName: string;
      elapsedSeconds: number;
    }
  | {
      type: "turn_admission";
      state: "queued" | "running";
      ahead: number;
    }
  | {
      type: "system";
      content: string;
      compactBoundary?: {
        trigger?: string;
        gitRef?: string;
      };
    }
  | {
      type: "subagent_progress";
      toolUseId?: string;
      content: string;
      /** See `tool.agentId`: the subagent this progress is reporting on. */
      agentId?: string;
      /** See `tool.ownerAgentId`: the subagent that emitted this progress. */
      ownerAgentId?: string;
      /**
       * How confidently `toolUseId` was correlated to this progress. Absent
       * means `authoritative`. Ignore a stored positional guess when routing
       * progress by tool-use id.
       */
      binding?: "authoritative" | "guess";
    }
  | {
      type: "subagent_model";
      /** The spawn call (Agent/Task tool use) the subagent runs under. */
      toolUseId: string;
      /** The model id the provider reported on the subagent's own response. */
      model: string;
    }
  | {
      type: "model_resolved";
      resolvedProviderId: ProviderId;
      resolvedModel: string;
      modelInfo?: TurnModelInfo;
      modelExecution?: ModelExecution;
      /** An Agent run reply ran on this model instead of the one the composer sent. */
      agentRunRoute?: { cause: import("../../src/lib/providers/provider.types").AgentRunRouteCause };
    }
  | import("../../src/lib/providers/turn-activity-evidence").ProviderActivityEvent
  | { type: "error"; message: string; recoverable: boolean }
  | { type: "done"; stop_reason?: string; accountProfileId?: string };

export interface ProviderRuntime {
  streamTurn: (args: StreamTurnArgs) => Promise<BridgeEvent[]>;
  startTurnStream: (
    args: StreamTurnArgs,
    options?: {
      onEvent?: (event: BridgeEvent) => void;
      onDone?: () => void;
      bufferEvents?: boolean;
    },
  ) => { ok: boolean; streamId: string };
  readTurnStream: (args: { streamId: string; cursor: number }) => {
    ok: boolean;
    events: BridgeEvent[];
    cursor: number;
    done: boolean;
    message?: string;
  };
  ackTurnStream: (args: { streamId: string; cursor: number }) => {
    ok: boolean;
    message?: string;
  };
  abortTurn: (args: { turnId: string }) => { ok: boolean; message: string };
  cleanupTask: (args: { taskId: string }) => { ok: boolean; message: string };
  respondApproval: (args: {
    turnId: string;
    requestId: string;
    approved: boolean;
    reason?: string;
    scope?: "once" | "always";
  }) => Promise<ProviderDecisionResponse & { message: string }>;
  respondUserInput: (args: {
    turnId: string;
    requestId: string;
    answers?: Record<string, string>;
    denied?: boolean;
  }) => Promise<ProviderDecisionResponse & { message: string }>;
  steerTurn: (
    args: ProviderSteerTurnRequest,
  ) => Promise<ProviderSteerTurnResponse>;
  checkAvailability: (args: {
    providerId: ProviderId;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  }) => Promise<ProviderAvailabilityResponse>;
  getCommandCatalog: (args: {
    providerId: ProviderId;
    cwd?: string;
    runtimeOptions?: StreamTurnArgs["runtimeOptions"];
  }) => Promise<ProviderCommandCatalogResult>;
  getConnectedToolStatus: (
    args: ConnectedToolStatusRequest,
  ) => Promise<ConnectedToolStatusResponse>;
  /** Turns this host process still runs, with the process boot time. */
  listLiveTurns: () => ProviderLiveTurns;
  shutdown: () => Promise<void>;
}
