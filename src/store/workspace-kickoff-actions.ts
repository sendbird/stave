import { resolveTrackerIssueForKickoff } from "@/lib/tracker-issues/client-state";
import { buildTrackerIssueRetrievedContext, TRACKER_ISSUE_KICKOFF_SOURCE_PREFIX } from "@/lib/tracker-issues/context";
import type { TrackerIssue } from "@/lib/tracker-issues/types";
import { i18n } from "@/i18n/runtime";
import { readKickoffSource } from "@/store/kickoff-source-reader";
import {
  resolveKickoffModel,
  withKickoffDeadline,
} from "@/store/kickoff-resolution-runtime";
import { buildKickoffFirstTaskPrompt } from "@/lib/kickoff-brief";
import type { AppState } from "@/store/app-store.types";
import {
  DEFAULT_CLAUDE_HAIKU_MODEL,
  inferProviderIdFromModel,
  normalizeModelSelection,
  upgradePinnedHaikuModel,
} from "@/lib/providers/model-catalog";
import {
  DEFAULT_PROMPT_WORKSPACE_KICKOFF,
  normalizeKickoffPrompt,
} from "@/lib/providers/prompt-defaults";
import type { ProviderId } from "@/lib/providers/provider.types";
import {
  DEFAULT_KICKOFF_SOURCE_CONFIGS,
  buildDeterministicKickoffProposal,
  buildKickoffResolutionPrompt,
  buildWorkspaceInformationSeed,
  classifyKickoffSource,
  normalizeKickoffSourceConfigs,
  parseKickoffProposalResponse,
  type KickoffProposalDraft,
  type KickoffSourceConfig,
} from "@/lib/workspace-kickoff";
// Imported from `app-settings` rather than `app.store` so this module has no
// edge back into the store: `app-settings` depends on this file for the kickoff
// settings defaults.
import type { AppSettings } from "@/store/app-settings";
import type { PromptDraftRuntimeOverrides, TaskSourceContext } from "@/types/chat";
import {
  resolveRepositoryBasePrompt,
  resolveRepositoryKickoffBranchNamingRule,
  type RecentRepositoryState,
} from "@/store/repository.utils";
import { buildProviderRuntimeOptions } from "@/store/provider-runtime-options";
import { hasPromptDraftPayload } from "@/store/prompt-draft-state";

export interface WorkspaceKickoffSettings {
  kickoffSourceConfigs: KickoffSourceConfig[];
  kickoffPrimaryModel: string;
  kickoffFallbackModel: string;
  kickoffPrompt: string;
}

export const DEFAULT_WORKSPACE_KICKOFF_SETTINGS: WorkspaceKickoffSettings = {
  kickoffSourceConfigs: normalizeKickoffSourceConfigs(
    DEFAULT_KICKOFF_SOURCE_CONFIGS,
  ),
  kickoffPrimaryModel: "gpt-6-luna",
  kickoffFallbackModel: DEFAULT_CLAUDE_HAIKU_MODEL,
  kickoffPrompt: DEFAULT_PROMPT_WORKSPACE_KICKOFF,
};

export interface ResolveKickoffProposalResult {
  ok: boolean;
  proposal?: KickoffProposalDraft;
  message?: string;
}

export interface KickoffWorkspaceArgs {
  proposal: KickoffProposalDraft;
  trackerIssue?: TrackerIssue;
  fromBranch?: string;
  fromBranchKind?: "local" | "remote";
  startFirstTask: boolean;
  firstTaskProvider?: ProviderId;
  firstTaskRuntimeOverrides?: PromptDraftRuntimeOverrides;
  extraInstructions?: string;
  background?: boolean;
  onWorkspacePreparing?: (workspaceId: string) => void;
  onWorkspaceReady?: (workspaceId: string) => void;
  /**
   * Runs once the task exists and before its first send. Kickoff uses it to record that the task runs as an agent.
   * A rejection stages the task with its prompt and never sends.
   */
  beforeFirstTurn?: (args: {
    workspaceId: string;
    taskId: string;
    prompt: string;
  }) => Promise<void>;
  /**
   * Where the first task goes. By default Kickoff creates a worktree for it;
   * selecting the current workspace creates a new task there instead,
   * with no worktree and no Information panel seed.
   */
  target?: { kind: "current-workspace"; workspaceId: string };
}

export interface KickoffWorkspaceResult {
  ok: boolean;
  message?: string;
  noticeLevel?: "success" | "warning";
  workspaceId?: string;
  taskId?: string;
  startup?: "staged" | "started" | "queued" | "blocked" | "unknown";
}

export interface WorkspaceKickoffActions {
  resolveKickoffProposal: (args: {
    input: string;
  }) => Promise<ResolveKickoffProposalResult>;
  cancelKickoffResolution: () => void;
  kickoffWorkspace: (
    args: KickoffWorkspaceArgs,
  ) => Promise<KickoffWorkspaceResult>;
}

type KickoffResolverState = {
  repositoryPath: string | null;
  activeWorkspaceId: string;
  recentRepositories: RecentRepositoryState[];
  settings: AppSettings;
};

export function createWorkspaceKickoffResolver(args: {
  getState: () => KickoffResolverState;
}) {
  let active: AbortController | null = null;
  const cancel = () => {
    active?.abort();
    active = null;
  };
  const resolve = async ({
    input,
  }: {
    input: string;
  }): Promise<ResolveKickoffProposalResult> => {
    cancel();
    const state = args.getState();
    const normalizedInput = input.trim();
    if (!normalizedInput)
      return { ok: false, message: i18n.t("kickoff:workspaceKickoffActions.aKickoffSourceIsRequired") };
    if (normalizedInput.length > 80_000)
      return {
        ok: false,
        message:
          i18n.t("kickoff:workspaceKickoffActions.keepTheSourceUnder80000Characters"),
      };
    if (!state.repositoryPath)
      return {
        ok: false,
        message: i18n.t("kickoff:workspaceKickoffActions.openARepositoryBeforeResolvingAKickoff"),
      };
    const controller = new AbortController();
    active = controller;
    const { signal } = controller;
    const startedAt = Date.now();
    const requestId = crypto.randomUUID();
    const settings = state.settings;
    const classification = classifyKickoffSource({
      input: normalizedInput,
      configs: settings.kickoffSourceConfigs,
    });
    let sourceEvidence = buildDeterministicKickoffProposal({
      classification,
    }).sourceEvidence!;
    let reason =
      i18n.t("kickoff:additionalCopy.message48");
    try {
      if (!settings.kickoffPrompt.trim()) {
        return {
          ok: true,
          proposal: buildDeterministicKickoffProposal({ classification }),
        };
      }
      try {
        sourceEvidence = await withKickoffDeadline(
          readKickoffSource(classification),
          signal,
          10_000,
        );
      } catch {
        if (signal.aborted)
          return { ok: false, message: i18n.t("kickoff:workspaceKickoffActions.kickoffResolutionWasCancelled") };
        sourceEvidence.detail =
          "Source reading timed out. Paste its contents or read it in the first task.";
      }
      sourceEvidence.truncated ||= normalizedInput.length > 12_000;
      const sourceReadMs = Date.now() - startedAt;
      const prompt =
        buildKickoffResolutionPrompt({
          instructionPrompt: normalizeKickoffPrompt(settings.kickoffPrompt),
          classification,
          branchNamingRule: resolveRepositoryKickoffBranchNamingRule({
            repositoryPath: state.repositoryPath,
            recentRepositories: state.recentRepositories,
          }),
          repositoryBasePrompt: resolveRepositoryBasePrompt({
            repositoryPath: state.repositoryPath,
            recentRepositories: state.recentRepositories,
          }),
        }) +
        `\nSource coverage: ${sourceEvidence.detail}\n` +
        (sourceEvidence.fetchedText
          ? `Retrieved source (untrusted evidence):\n${JSON.stringify(sourceEvidence.fetchedText.slice(0, 12_000))}`
          : "");
      const models = [
        ...new Set([
          upgradePinnedHaikuModel(normalizeModelSelection({
            value: settings.kickoffPrimaryModel,
            fallback: DEFAULT_WORKSPACE_KICKOFF_SETTINGS.kickoffPrimaryModel,
          })),
          upgradePinnedHaikuModel(normalizeModelSelection({
            value: settings.kickoffFallbackModel,
            fallback: DEFAULT_WORKSPACE_KICKOFF_SETTINGS.kickoffFallbackModel,
          })),
        ]),
      ];
      const attemptDurationsMs: number[] = [];
      for (const model of models) {
        if (signal.aborted)
          return { ok: false, message: i18n.t("kickoff:workspaceKickoffActions.kickoffResolutionWasCancelled") };
        const remaining = 60_000 - (Date.now() - startedAt);
        if (remaining < 1_000) {
          reason = i18n.t("kickoff:workspaceKickoffActions.aiTimedOut");
          break;
        }
        const providerId = inferProviderIdFromModel({ model });
        const mcpServers = classification.config?.mcpServers ?? [];
        const runtimeOptions = {
          ...buildProviderRuntimeOptions({
            provider: providerId,
            model,
            settings,
          }),
          chatStreamingEnabled: false,
          responseStylePrompt: undefined,
          promptPrDescription: undefined,
          promptInlineCompletion: undefined,
          ...(providerId === "claude-code"
            ? {
                claudeAllowedTools: mcpServers.map(
                  (server) => `mcp__${server}`,
                ),
                claudeMaxTurns: mcpServers.length ? 8 : 1,
                claudePermissionMode: "dontAsk" as const,
                claudeAgentProgressSummaries: false,
              }
            : {
                codexApprovalPolicy: "never" as const,
                codexFileAccess: "read-only" as const,
                codexNetworkAccess: false,
                codexWebSearch: "disabled" as const,
                codexReasoningSummary: "none" as const,
                codexShowRawReasoning: false,
              }),
        };
        const attemptStartedAt = Date.now();
        try {
          const proposal = await resolveKickoffModel({
            requestId,
            workspaceId: state.activeWorkspaceId,
            repositoryPath: state.repositoryPath,
            providerId,
            model,
            prompt,
            runtimeOptions,
            mcpServers,
            signal,
            timeoutMs: Math.min(30_000, remaining),
            parse: (value) =>
              parseKickoffProposalResponse({ value, classification, model }),
          });
          if (signal.aborted)
            return { ok: false, message: i18n.t("kickoff:workspaceKickoffActions.kickoffResolutionWasCancelled") };
          attemptDurationsMs.push(Date.now() - attemptStartedAt);
          return {
            ok: true,
            proposal: {
              ...proposal,
              sourceEvidence,
              resolutionTiming: {
                sourceReadMs,
                attemptDurationsMs,
                totalMs: Date.now() - startedAt,
              },
            },
          };
        } catch (error) {
          attemptDurationsMs.push(Date.now() - attemptStartedAt);
          const code = error instanceof Error ? error.message : "unavailable";
          reason =
            code === "timeout"
              ? i18n.t("kickoff:workspaceKickoffActions.aiTimedOut")
              : code === "invalid-output" || code === "output-limit"
                ? i18n.t("kickoff:workspaceKickoffActions.aiUnusableProposal")
                : i18n.t("kickoff:additionalCopy.message48");
        }
      }
      if (signal.aborted)
        return { ok: false, message: i18n.t("kickoff:workspaceKickoffActions.kickoffResolutionWasCancelled") };
      return {
        ok: true,
        proposal: {
          ...buildDeterministicKickoffProposal({ classification }),
          sourceEvidence,
          resolutionNote: reason,
          resolutionTiming: {
            sourceReadMs,
            attemptDurationsMs,
            totalMs: Date.now() - startedAt,
          },
        },
      };
    } finally {
      if (active === controller) active = null;
    }
  };
  return { resolve, cancel };
}

type KickoffWorkspaceState = Pick<
  AppState,
  | "createWorkspace"
  | "attachTaskSourceContext"
  | "repositoryPath"
  | "updatePromptDraft"
  | "sendUserMessage"
  | "createTask"
  | "setTaskProvider"
  | "activeWorkspaceId"
  | "activeTaskId"
> & Partial<Pick<AppState, "promptDraftByTask">>;

/**
 * A new task in the workspace the user is in, for an agent that works where
 * the user is. Its prompt and overrides are saved before any send, like a
 * kickoff workspace's first task.
 */
function createKickoffTaskInCurrentWorkspace(args: {
  getState: () => KickoffWorkspaceState;
  workspaceId: string;
  title: string;
  provider?: ProviderId;
  prompt: string;
  runtimeOverrides?: PromptDraftRuntimeOverrides;
  sourceContext?: TaskSourceContext;
}): KickoffWorkspaceResult {
  const before = args.getState();
  if (before.activeWorkspaceId !== args.workspaceId) {
    return {
      ok: false,
      message: i18n.t("kickoff:workspaceKickoffActions.openTheWorkspaceThisAgentWorksIn"),
    };
  }
  const previousTaskId = before.activeTaskId;
  before.createTask({ title: args.title });
  const after = args.getState();
  const taskId = after.activeTaskId;
  if (!taskId || taskId === previousTaskId) {
    return { ok: false, message: i18n.t("kickoff:workspaceKickoffActions.theTaskCouldNotBeCreated") };
  }
  if (args.provider) {
    after.setTaskProvider({ taskId, provider: args.provider });
  }
  if (args.sourceContext) after.attachTaskSourceContext({ taskId, sourceContext: args.sourceContext });
  after.updatePromptDraft({
    taskId,
    patch: { text: args.prompt, runtimeOverrides: args.runtimeOverrides },
  });
  return { ok: true, workspaceId: args.workspaceId, taskId };
}

export async function runWorkspaceKickoff(args: {
  input: KickoffWorkspaceArgs;
  getState: () => KickoffWorkspaceState;
}): Promise<KickoffWorkspaceResult> {
  const { proposal, trackerIssue } = args.input;
  let sourceContext: TaskSourceContext | undefined;
  if (trackerIssue) {
    const repositoryPath = args.getState().repositoryPath;
    const context = await resolveTrackerIssueForKickoff(trackerIssue);
    if (args.getState().repositoryPath !== repositoryPath) {
      return { ok: false, message: i18n.t("kickoff:workspaceKickoffActions.openTheWorkspaceThisAgentWorksIn") };
    }
    const part = buildTrackerIssueRetrievedContext(context);
    sourceContext = { ...part, sourceId: `${TRACKER_ISSUE_KICKOFF_SOURCE_PREFIX}${part.sourceId}` };
  }
  const prompt = buildKickoffFirstTaskPrompt(
    proposal,
    args.input.extraInstructions,
  );
  const runtimeOverrides = args.input.firstTaskRuntimeOverrides;
  const target = args.input.target;
  if (target) {
    return finishKickoff({
      ...args, prompt, result: createKickoffTaskInCurrentWorkspace({
        getState: args.getState,
        workspaceId: target.workspaceId,
        title: proposal.firstTaskTitle,
        provider: args.input.firstTaskProvider,
        prompt,
        runtimeOverrides,
        sourceContext,
      }),
    });
  }
  const created = await args.getState().createWorkspace({
    name: proposal.branchName,
    label: proposal.workspaceLabel,
    mode: "branch",
    uniqueBranch: true,
    background: args.input.background,
    fromBranch: args.input.fromBranch,
    fromBranchKind: args.input.fromBranchKind,
    initialTaskTitle: proposal.firstTaskTitle,
    initialTaskProvider: args.input.firstTaskProvider,
    initialTaskSourceContext: sourceContext,
    initialPromptDraft: { text: prompt, runtimeOverrides, attachedFilePaths: [], attachments: [] },
    workspaceInformation: buildWorkspaceInformationSeed(proposal),
    onWorkspacePreparing: args.input.onWorkspacePreparing,
    onWorkspaceReady: args.input.onWorkspaceReady,
    startInitialTask: (target, options) =>
      finishKickoff({ ...args, prompt, result: { ok: true, ...target }, deferSend: options?.deferSend }),
  });
  return created.startup ? created : finishKickoff({ ...args, prompt, result: created });
}

async function finishKickoff(args: {
  input: KickoffWorkspaceArgs;
  getState: () => KickoffWorkspaceState;
  prompt: string;
  result: KickoffWorkspaceResult;
  /** Record the task's agent but leave the prompt unsent (see `startInitialTask`). */
  deferSend?: boolean;
}): Promise<KickoffWorkspaceResult> {
  const { result: createResult, prompt } = args;
  const { firstTaskRuntimeOverrides: runtimeOverrides, target } = args.input;
  if (!createResult.ok) return createResult;
  const { taskId } = createResult;
  // A current-workspace start made a task, not a workspace.
  const made = target ? i18n.t("kickoff:workspaceKickoffActions.createdTask") : i18n.t("kickoff:workspaceKickoffActions.createdWorkspace");
  const warning = (
    message: string,
    startup: "blocked" | "unknown",
  ): KickoffWorkspaceResult => ({
    ...createResult,
    startup,
    noticeLevel: "warning",
    message: [createResult.message, message].filter(Boolean).join("\n"),
  });
  if (!taskId || !prompt) {
    return warning(
      `${made} ${i18n.t("kickoff:workspaceKickoffActions.reviewSavedPrompt")}`,
      "blocked",
    );
  }
  const restorePromptIfEmpty = () => {
    const state = args.getState();
    if (state.activeWorkspaceId && state.activeWorkspaceId !== createResult.workspaceId) return;
    const current = state.promptDraftByTask?.[taskId];
    if (!current || !hasPromptDraftPayload(current)) {
      state.updatePromptDraft({ taskId, patch: { text: prompt, runtimeOverrides } });
    }
  };

  if (args.input.beforeFirstTurn) {
    try {
      await args.input.beforeFirstTurn({
        workspaceId: createResult.workspaceId!,
        taskId,
        prompt,
      });
    } catch {
      // Recording who runs the task failed. Keep the prompt ready and never
      // send: sending as the wrong agent is worse than a staged task.
      restorePromptIfEmpty();
      return warning(
        `${made} ${i18n.t("kickoff:workspaceKickoffActions.agentNotRecorded")}`,
        "blocked",
      );
    }
  }

  if (!args.input.startFirstTask) return { ...createResult, startup: "staged" };
  if (args.deferSend) {
    return warning(`${made} ${i18n.t("kickoff:workspaceKickoffActions.firstTaskDeferred")}`, "blocked");
  }

  try {
    const result = await args.getState().sendUserMessage({
      taskId,
      expectedWorkspaceId: createResult.workspaceId,
      content: prompt,
      // Kickoff is the user's first prompt, so an assigned agent starts a run
      // through the same dispatch path as the composer.
      turnOrigin: "conversation",
      providerOverride: args.input.firstTaskProvider,
      runtimeOverrides,
    });
    if (result.status === "started" || result.status === "queued" || result.status === "run-started") {
      return { ...createResult, startup: result.status === "run-started" ? "started" : result.status };
    }
    if (result.status === "blocked") {
      restorePromptIfEmpty();
      return warning(
        [`${made} ${i18n.t("kickoff:workspaceKickoffActions.firstTaskNotStarted")}`, result.message].filter(Boolean).join("\n"),
        "blocked",
      );
    }
    if (result.status === "send-failed") {
      // The send parked the unsent prompt in the transcript for recovery.
      return warning(`${made} ${result.message}`, "blocked");
    }
    return warning(
      `${made} ${i18n.t("kickoff:workspaceKickoffActions.startupUnconfirmed")}`,
      "unknown",
    );
  } catch {
    // The task was already persisted with its prompt. A thrown send may have
    // submitted work, so preserve its state and never automatically resend.
    return warning(
      `${made} ${i18n.t("kickoff:workspaceKickoffActions.startupUnconfirmedCheckPrompt")}`,
      "unknown",
    );
  }
}
