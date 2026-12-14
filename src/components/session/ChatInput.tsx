import { i18n, useTranslation } from "@/i18n";
import { useAccountRuntimeOptions, useProviderAccounts } from "@/lib/providers/use-provider-accounts";
import {
  accountSwitchForSelection,
  buildConnectionModelSelectorOptions,
  readRememberedSubscriptionAccounts,
  rememberSubscriptionAccounts,
  selectedConnectionAccount,
  subscriptionAccountSelection,
  tagSelectedConnectionOptions,
} from "@/lib/providers/account-model-options";
import { selectedProviderAccount } from "@/lib/providers/provider-account-selection";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  buildAutoModelSelectorOption,
  buildModelEnrichmentFromCatalogs,
  buildModelSelectorOptions,
  buildModelSelectorValue,
  type ModelSelectorOption,
} from "@/components/ai-elements/model-selector";
import type { PromptInputProviderModeStatus } from "@/components/ai-elements/prompt-input-provider-mode";
import { STANCE_LABELS } from "@/lib/providers/auto-routing-profile";
import { getTurnModelInfoLabel } from "@/lib/providers/turn-model-info";
import { formatAutoRoutingSignalSummary } from "@/lib/routing/auto-routing";
import { isRoutedDecision } from "@/components/auto-routing";
import { findComposerAutoRoute } from "./turn-route-trace";
import { toast } from "@/components/ui";
import { buildCommandPaletteItems } from "@/lib/commands";
import {
  CLAUDE_PROVIDER_MODE_PRESETS,
  CODEX_PROVIDER_MODE_PRESETS,
  CURSOR_PROVIDER_MODE_PRESETS,
  KIRO_PROVIDER_MODE_PRESETS,
  OPENCODE_PROVIDER_MODE_PRESETS,
  detectClaudeProviderModePreset,
  detectCodexProviderModePreset,
  detectCursorProviderModePreset,
  detectKiroProviderModePreset,
  detectOpenCodeProviderModePreset,
  resolveClaudeProviderModePresentation,
  resolveCodexProviderModePresentation,
  resolveCursorProviderModePresentation,
  resolveKiroProviderModePresentation,
  resolveOpenCodeProviderModePresentation,
  type ProviderModePresetDefinition,
  type ProviderModePresetId,
} from "@/lib/providers/provider-mode-presets";
import { applyModelRuntimePreference } from "@/lib/providers/model-runtime-preferences";
import {
  buildAutoRoutingSelectionOverrides,
  buildModelSelectionRuntimeOverrides,
} from "@/lib/providers/model-effort";
import type { ClaudeSettingSource } from "@/lib/providers/provider.types";
import {
  getCachedProviderCommandCatalog,
  getInitialProviderCommandCatalog,
  setCachedProviderCommandCatalog,
  toProviderCommandCatalogState,
  type ProviderCommandCatalogState,
} from "@/lib/providers/provider-command-catalog";
import {
  clampCodexEffortToModel,
  getDefaultModelForProvider,
  getProviderLabel,
  listProviderIds,
  normalizeModelSelection,
  providerSupportsNativeCommandCatalog,
} from "@/lib/providers/model-catalog";
import {
  normalizeModelShortcutEfforts,
  normalizeModelShortcutKeys,
  resolveModelShortcutEffort,
} from "@/lib/providers/model-shortcuts";
import { useProviderModelCatalogs } from "@/lib/providers/use-provider-model-catalogs";
import {
  CLAUDE_EFFORT_OPTIONS,
  CODEX_EFFORT_OPTIONS,
  KIRO_EFFORT_OPTIONS,
  OPENCODE_EFFORT_OPTIONS,
  findOptionLabel,
} from "@/lib/providers/runtime-option-contract";
import { getEffectiveSkillEntries } from "@/lib/skills/catalog";
import {
  canTakeOverTask,
  getTaskControlOwner,
  isTaskArchived,
  isTaskManaged,
} from "@/lib/tasks";
import { useReviewTaskControls } from "@/components/session/use-review-task-controls";
import { holdsComposerTurn, usePendingAutoRoutingStore } from "@/store/pending-auto-routing-store";
import { useAppStore } from "@/store/app.store";
import { selectEffectiveSettings } from "@/store/project-settings-overrides";
import { useTaskReviewModeStore } from "@/store/task-review-mode-store";
import { dispatchTopBarPrAction } from "@/components/layout/top-bar-pr-events";
import {
  resolvePromptDraftModelForProvider,
  resolvePromptDraftRuntimeState,
} from "@/store/prompt-draft-runtime";
import { resolveSupportedOpenCodeEffort } from "@/lib/providers/opencode-model-efforts";
import { useShallow } from "zustand/react/shallow";
import {
  buildChatInputGoalStatus,
  buildChatInputRuntimeStatusItems,
  buildCommandCatalogRuntimeOptions,
} from "./chat-input.runtime";
import { useScopedTaskId } from "./task-scope-context";
import {
  EMPTY_MESSAGES,
  EMPTY_PROMPT_DRAFT,
  shouldEnablePromptInputWindowShortcuts,
} from "./chat-input.utils";
import { ChatInputComposer } from "./ChatInputComposer";

const PROVIDER_IDS = listProviderIds();
const INACTIVE_CLAUDE_SETTING_SOURCES: ClaudeSettingSource[] = ["project"];
const INACTIVE_CLAUDE_SETTINGS = [
  "auto",
  false,
  false,
  true,
  0,
  INACTIVE_CLAUDE_SETTING_SOURCES,
  "medium",
  "adaptive",
  false,
  "",
] as const;
const INACTIVE_CODEX_SETTINGS = [
  "workspace-write",
  false,
  "untrusted",
  "medium",
  "cached",
  false,
  "auto",
  "auto",
  "",
  false,
] as const;
const EMPTY_PROVIDER_MODE_PRESETS: readonly ProviderModePresetDefinition[] = [];

function BaseChatInput() {
  useTranslation();
  const [providerCommandCatalog, setProviderCommandCatalog] = useState(() =>
    getCachedProviderCommandCatalog({
      providerId: "claude-code",
    }),
  );
  const activeTaskId = useScopedTaskId();
  const reviewShown = useTaskReviewModeStore((state) => state.byTask[activeTaskId]?.mode === "review");
  const windowShortcutsEnabled = useAppStore((state) =>
    shouldEnablePromptInputWindowShortcuts({
      scopedTaskId: activeTaskId,
      activeTaskId: state.activeTaskId,
      reviewShown,
    }),
  );
  const [
    providerAvailability,
    providerCommandCatalogRefreshNonce,
    setTaskProvider,
    updatePromptDraft,
    updateSettings,
    updateModelRuntimePreference,
    refreshSkillCatalog,
    sendUserMessage,
  ] = useAppStore(
    useShallow(
      (state) =>
        [
          state.providerAvailability,
          state.providerCommandCatalogRefreshNonce,
          state.setTaskProvider,
          state.updatePromptDraft,
          state.updateSettings,
          state.updateModelRuntimePreference,
          state.refreshSkillCatalog,
          state.sendUserMessage,
        ] as const,
    ),
  );
  const activeTask = useAppStore(
    (state) =>
      state.tasks.find(
        (task) => task.id === activeTaskId && !isTaskArchived(task),
      ) ?? null,
  );
  const draftProvider = useAppStore((state) => state.draftProvider);
  const activeProvider = activeTask?.provider ?? draftProvider;
  const accountOptions = useAccountRuntimeOptions();
  const commandAccountId = selectedProviderAccount(activeProvider, accountOptions);
  const activeProviderGoal = useAppStore(
    (state) => state.providerGoalByTask[activeTaskId] ?? null,
  );
  const codexBinaryPathForCatalog = useAppStore(
    (state) => state.settings.codexBinaryPath,
  );
  const cursorBinaryPathForCatalog = useAppStore(
    (state) => state.settings.cursorBinaryPath,
  );
  const kiroBinaryPathForCatalog = useAppStore(
    (state) => state.settings.kiroBinaryPath,
  );
  const opencodeBinaryPathForCatalog = useAppStore(
    (state) => state.settings.opencodeBinaryPath,
  );
  const promptDraftRuntimeOverrides = useAppStore(
    (state) =>
      state.promptDraftByTask[activeTaskId || "draft:session"]
        ?.runtimeOverrides,
  );
  const workspaceCwd = useAppStore(
    (state) =>
      state.workspacePathById[state.activeWorkspaceId] ??
      state.repositoryPath ??
      undefined,
  );
  // Current-branch PR identity, so an attached PR-context part can be shown as
  // stale once the PR head moves (`src/lib/pr-context.ts`).
  const currentPrUrl = useAppStore(
    (state) =>
      state.workspacePrInfoById[state.activeWorkspaceId]?.pr?.url ?? null,
  );
  const currentPrHeadSha = useAppStore(
    (state) =>
      state.workspacePrInfoById[state.activeWorkspaceId]?.pr?.headRefOid ??
      null,
  );
  const activeMessageCount = useAppStore(
    (state) =>
      Math.max(
        state.messageCountByTask[activeTaskId] ?? 0,
        (state.messagesByTask[activeTaskId] ?? EMPTY_MESSAGES).length,
      ),
  );
  const activeTurnId = useAppStore(
    (state) => state.activeTurnIdsByTask[activeTaskId] ?? null,
  );
  // A send waiting on Auto's classifier has no turn yet, but to the user it is
  // already running: Stop and Esc must reach it (abortTaskTurn cancels it).
  const autoRoutePending = usePendingAutoRoutingStore((state) =>
    holdsComposerTurn(state.byTaskId[activeTaskId]),
  );
  const isTurnActive = Boolean(activeTurnId) || autoRoutePending;
  const [
    modelClaude,
    modelCodex,
    modelCursor,
    modelKiro,
    modelOpenCode,
    skillsEnabled,
    skillsAutoSuggest,
    providerTimeoutMs,
    modelShortcutKeys,
    modelShortcutEfforts,
    autoRoutingEnabled,
  ] = useAppStore(
    useShallow((state) => {
      // Settings scope: the open project's model defaults, when it has any.
      const effective = selectEffectiveSettings(state);
      return [
        effective.modelClaude,
        effective.modelCodex,
        effective.modelCursor,
        effective.modelKiro,
        effective.modelOpenCode,
        state.settings.skillsEnabled,
        state.settings.skillsAutoSuggest,
        state.settings.providerTimeoutMs,
        state.settings.modelShortcutKeys,
        state.settings.modelShortcutEfforts,
        state.settings.autoRoutingEnabled,
      ] as const;
    }),
  );
  const autoRoutingStance = useAppStore(
    (state) => state.settings.autoRoutingProfile.stance,
  );
  const [autoRoutingDecisionRecord, routedProvider, routedModel, routedModelInfo, routedResolution] = useAppStore(
    useShallow((state) => {
      if (!autoRoutingEnabled) return [null, undefined, undefined, undefined, undefined] as const;
      const record = state.autoRoutingDecisionByTask[activeTaskId];
      const routedRecord = isRoutedDecision(record) ? record : null;
      const route = findComposerAutoRoute(
        state.messagesByTask[activeTaskId] ?? EMPTY_MESSAGES,
        activeTaskId,
        state.activeTurnIdsByTask[activeTaskId],
        routedRecord?.turnId,
      );
      return [
        route?.turnId && route.turnId === routedRecord?.turnId ? routedRecord : null,
        route?.providerId,
        route?.model,
        route?.modelInfo,
        route?.resolution,
      ] as const;
    }),
  );
  const providerSelectionTarget = activeTaskId || "draft:session";
  const activeModel =
    activeProvider === "claude-code"
      ? resolvePromptDraftModelForProvider({
          providerId: activeProvider,
          runtimeOverrides: promptDraftRuntimeOverrides,
          fallbackModel: modelClaude,
        })
      : resolvePromptDraftModelForProvider({
          providerId: activeProvider,
          runtimeOverrides: promptDraftRuntimeOverrides,
          fallbackModel:
            activeProvider === "codex"
              ? modelCodex
              : activeProvider === "cursor"
                ? modelCursor
                : activeProvider === "kiro"
                  ? modelKiro
                  : modelOpenCode,
        });
  const cursorMode = useAppStore((state) => state.settings.cursorMode);
  const cursorApprovalMode = useAppStore((state) =>
    activeProvider === "cursor"
      ? applyModelRuntimePreference({
          settings: selectEffectiveSettings(state),
          providerId: activeProvider,
          model: activeModel,
        }).cursorApprovalMode
      : selectEffectiveSettings(state).cursorApprovalMode,
  );
  const kiroApprovalMode = useAppStore((state) =>
    activeProvider === "kiro"
      ? applyModelRuntimePreference({
          settings: selectEffectiveSettings(state),
          providerId: activeProvider,
          model: activeModel,
        }).kiroApprovalMode
      : selectEffectiveSettings(state).kiroApprovalMode,
  );
  const opencodeApprovalMode = useAppStore((state) =>
    activeProvider === "opencode"
      ? applyModelRuntimePreference({
          settings: selectEffectiveSettings(state),
          providerId: activeProvider,
          model: activeModel,
        }).opencodeApprovalMode
      : selectEffectiveSettings(state).opencodeApprovalMode,
  );
  const opencodeEffort = useAppStore((state) => {
    if (activeProvider !== "opencode") {
      return "medium" as const;
    }
    return applyModelRuntimePreference({
      settings: selectEffectiveSettings(state),
      providerId: activeProvider,
      model: activeModel,
    }).opencodeEffort;
  });
  const kiroEffort = useAppStore((state) => {
    if (activeProvider !== "kiro") {
      return "medium" as const;
    }
    return applyModelRuntimePreference({
      settings: selectEffectiveSettings(state),
      providerId: activeProvider,
      model: activeModel,
    }).kiroEffort;
  });
  const [
    claudePermissionMode,
    claudeAllowDangerouslySkipPermissions,
    claudeSandboxEnabled,
    claudeAllowUnsandboxedCommands,
    claudeTaskBudgetTokens,
    claudeSettingSources,
    savedClaudeEffort,
    claudeThinkingMode,
    claudeAgentProgressSummaries,
    claudeBinaryPath,
  ] = useAppStore(
    useShallow((state) => {
      if (activeProvider !== "claude-code") {
        return INACTIVE_CLAUDE_SETTINGS;
      }
      const settings = applyModelRuntimePreference({
        settings: selectEffectiveSettings(state),
        providerId: activeProvider,
        model: activeModel,
      });
      return [
        settings.claudePermissionMode,
        settings.claudeAllowDangerouslySkipPermissions,
        settings.claudeSandboxEnabled,
        settings.claudeAllowUnsandboxedCommands,
        settings.claudeTaskBudgetTokens,
        settings.claudeSettingSources,
        settings.claudeEffort,
        settings.claudeThinkingMode,
        settings.claudeAgentProgressSummaries,
        settings.claudeBinaryPath,
      ] as const;
    }),
  );
  const [
    codexFileAccess,
    codexNetworkAccess,
    codexApprovalPolicy,
    savedCodexReasoningEffort,
    codexWebSearch,
    codexShowRawReasoning,
    codexReasoningSummary,
    codexReasoningSummarySupport,
    codexBinaryPath,
    codexFastMode,
  ] = useAppStore(
    useShallow((state) => {
      if (activeProvider !== "codex") {
        return INACTIVE_CODEX_SETTINGS;
      }
      const settings = applyModelRuntimePreference({
        settings: selectEffectiveSettings(state),
        providerId: activeProvider,
        model: activeModel,
      });
      return [
        settings.codexFileAccess,
        settings.codexNetworkAccess,
        settings.codexApprovalPolicy,
        settings.codexReasoningEffort,
        settings.codexWebSearch,
        settings.codexShowRawReasoning,
        settings.codexReasoningSummary,
        settings.codexReasoningSummarySupport,
        settings.codexBinaryPath,
        settings.codexFastMode,
      ] as const;
    }),
  );
  const claudeEffort =
    promptDraftRuntimeOverrides?.claudeEffort ?? savedClaudeEffort;
  const codexReasoningEffort =
    promptDraftRuntimeOverrides?.codexReasoningEffort ?? savedCodexReasoningEffort;
  const skillCatalog = useAppStore((state) => state.skillCatalog);
  const taskRuntimeState = useMemo(
    () =>
      resolvePromptDraftRuntimeState({
        promptDraft: promptDraftRuntimeOverrides
          ? {
              ...EMPTY_PROMPT_DRAFT,
              runtimeOverrides: promptDraftRuntimeOverrides,
            }
          : null,
        fallback: {
          claudePermissionMode,
          cursorMode,
          kiroEffort,
          opencodeEffort,
        },
      }),
    [
      claudePermissionMode,
      cursorMode,
      kiroEffort,
      opencodeEffort,
      promptDraftRuntimeOverrides,
    ],
  );
  const effectiveClaudePermissionMode = taskRuntimeState.claudePermissionMode;
  const effectiveKiroEffort = taskRuntimeState.kiroEffort ?? kiroEffort;
  // Only a level the selected model offers is sent, so only that one is shown.
  const effectiveOpenCodeEffort =
    activeProvider === "opencode"
      ? resolveSupportedOpenCodeEffort({
          model: activeModel,
          effort: taskRuntimeState.opencodeEffort ?? opencodeEffort,
        })
      : undefined;
  const catalogRuntimeOptions = useMemo(
    () => ({
      ...(codexBinaryPathForCatalog
        ? { codexBinaryPath: codexBinaryPathForCatalog }
        : {}),
      ...(cursorBinaryPathForCatalog
        ? { cursorBinaryPath: cursorBinaryPathForCatalog }
        : {}),
      ...(kiroBinaryPathForCatalog
        ? { kiroBinaryPath: kiroBinaryPathForCatalog }
        : {}),
      ...(opencodeBinaryPathForCatalog
        ? { opencodeBinaryPath: opencodeBinaryPathForCatalog }
        : {}),
    }),
    [
      codexBinaryPathForCatalog,
      cursorBinaryPathForCatalog,
      kiroBinaryPathForCatalog,
      opencodeBinaryPathForCatalog,
    ],
  );
  const providerModelCatalogs = useProviderModelCatalogs({
    enabled: true,
    cwd: workspaceCwd,
    runtimeOptions: catalogRuntimeOptions,
  });
  const accountProfiles = useProviderAccounts((state) => state.profiles);
  // The picker lists each runtime's own models next to its API connections,
  // even while a connection is the selected account.
  useEffect(() => {
    rememberSubscriptionAccounts(accountOptions, accountProfiles);
  }, [accountOptions, accountProfiles]);
  const subscriptionCatalogRuntimeOptions = useMemo(
    () => ({ ...catalogRuntimeOptions, ...subscriptionAccountSelection(accountOptions, accountProfiles, readRememberedSubscriptionAccounts()) }),
    [accountOptions, accountProfiles, catalogRuntimeOptions],
  );
  const subscriptionModelCatalogs = useProviderModelCatalogs({
    enabled: true,
    cwd: workspaceCwd,
    runtimeOptions: subscriptionCatalogRuntimeOptions,
  });
  const activeConnectionAccountId = selectedConnectionAccount(activeProvider, accountOptions, accountProfiles);
  const isEmpty = activeMessageCount === 0;
  const activeProviderAvailable = providerAvailability[activeProvider];
  const isAutoRoutingSelected =
    promptDraftRuntimeOverrides?.autoRouting === true;
  const autoModelOption = useMemo<ModelSelectorOption>(
    () =>
      buildAutoModelSelectorOption({
        providerId: activeProvider,
        available: autoRoutingEnabled,
        stanceLabel: STANCE_LABELS[autoRoutingStance],
        pending: autoRoutePending,
        routed: routedModel && routedProvider
          ? {
              label: getTurnModelInfoLabel({
                model: routedModel,
                providerId: routedProvider,
                modelInfo: routedModelInfo ? { ...routedModelInfo, fastMode: false } : undefined,
              }).replace(/^Claude /, ""),
              description: autoRoutingDecisionRecord
                ? `${autoRoutingDecisionRecord.decision.ruleReason} — ${formatAutoRoutingSignalSummary(autoRoutingDecisionRecord.decision.signals)}`
                : routedResolution?.ruleReason || routedResolution?.rationale,
            }
          : null,
      }),
    [
      activeProvider,
      autoRoutePending,
      autoRoutingDecisionRecord,
      autoRoutingEnabled,
      autoRoutingStance,
      routedProvider,
      routedModel,
      routedModelInfo,
      routedResolution,
      i18n.language,
    ],
  );
  const selectedModelOption = isAutoRoutingSelected
    ? autoModelOption
    : buildModelSelectorValue({
        providerId: activeProvider,
        model: activeModel,
        label: providerModelCatalogs.catalogs[
          activeProvider
        ].entries.find((entry) => entry.model === activeModel)?.displayName,
        description: providerModelCatalogs.catalogs[activeProvider].entries.find((entry) => entry.model === activeModel)?.description,
        available: activeProviderAvailable,
        accountProfileId: activeConnectionAccountId,
      });
  const modelEnrichment = useMemo(
    () => buildModelEnrichmentFromCatalogs(providerModelCatalogs.catalogs),
    [providerModelCatalogs.catalogs],
  );
  const modelOptions = useMemo<ModelSelectorOption[]>(
    () => [
      autoModelOption,
      ...buildModelSelectorOptions({
        providerIds: PROVIDER_IDS,
        availabilityByProvider: providerAvailability,
        modelsByProvider: {
          "claude-code": providerModelCatalogs.catalogs["claude-code"].models,
          codex: providerModelCatalogs.catalogs.codex.models,
          cursor: providerModelCatalogs.catalogs.cursor.models,
          kiro: providerModelCatalogs.catalogs.kiro.models,
          opencode: providerModelCatalogs.catalogs.opencode.models,
        },
        enrichmentByModel: modelEnrichment,
      }),
    ],
    [
      autoModelOption,
      modelEnrichment,
      providerModelCatalogs.catalogs,
      providerAvailability,
    ],
  );
  const accountModelOptions = useMemo(
    () => tagSelectedConnectionOptions(modelOptions, accountOptions, accountProfiles),
    [accountOptions, accountProfiles, modelOptions],
  );
  const pickerModelOptions = useMemo<ModelSelectorOption[]>(
    () => [
      autoModelOption,
      ...buildModelSelectorOptions({
        providerIds: PROVIDER_IDS,
        // While a runtime's account is a connection, its own models are on
        // another account: offer them, and picking one switches back.
        availabilityByProvider: Object.fromEntries(PROVIDER_IDS.map((providerId) => [providerId,
          selectedConnectionAccount(providerId, accountOptions, accountProfiles) ? true : providerAvailability[providerId]])),
        modelsByProvider: {
          "claude-code": subscriptionModelCatalogs.catalogs["claude-code"].models,
          codex: subscriptionModelCatalogs.catalogs.codex.models,
          cursor: subscriptionModelCatalogs.catalogs.cursor.models,
          kiro: subscriptionModelCatalogs.catalogs.kiro.models,
          opencode: subscriptionModelCatalogs.catalogs.opencode.models,
        },
        enrichmentByModel: buildModelEnrichmentFromCatalogs(subscriptionModelCatalogs.catalogs),
      }),
      ...buildConnectionModelSelectorOptions({ profiles: accountProfiles, selection: accountOptions, availabilityByProvider: providerAvailability }),
    ],
    [accountOptions, accountProfiles, autoModelOption, providerAvailability, subscriptionModelCatalogs.catalogs],
  );
  const normalizedModelShortcutKeys = useMemo(
    () => normalizeModelShortcutKeys(modelShortcutKeys),
    [modelShortcutKeys],
  );
  const normalizedModelShortcutEfforts = useMemo(
    () => normalizeModelShortcutEfforts(modelShortcutEfforts),
    [modelShortcutEfforts],
  );
  const managedTaskOwner = isTaskManaged(activeTask)
    ? getTaskControlOwner(activeTask)
    : null;
  const canTakeOverManagedTask = canTakeOverTask({
    task: activeTask,
  });
  const effortLabel = useMemo(() => {
    if (activeProvider === "claude-code") {
      return findOptionLabel(CLAUDE_EFFORT_OPTIONS, claudeEffort);
    }
    if (activeProvider === "codex") {
      return findOptionLabel(CODEX_EFFORT_OPTIONS, codexReasoningEffort);
    }
    if (activeProvider === "kiro") {
      return findOptionLabel(KIRO_EFFORT_OPTIONS, effectiveKiroEffort);
    }
    if (activeProvider === "opencode") {
      return effectiveOpenCodeEffort
        ? findOptionLabel(OPENCODE_EFFORT_OPTIONS, effectiveOpenCodeEffort)
        : undefined;
    }
    return undefined;
  }, [
    activeProvider,
    claudeEffort,
    codexReasoningEffort,
    effectiveKiroEffort,
    effectiveOpenCodeEffort,
  ]);
  const effortValue =
    activeProvider === "claude-code"
      ? claudeEffort
      : activeProvider === "codex"
        ? codexReasoningEffort
        : activeProvider === "kiro"
          ? effectiveKiroEffort
          : activeProvider === "opencode"
            ? effectiveOpenCodeEffort
            : promptDraftRuntimeOverrides?.cursorEffort;
  const goalStatus = useMemo(
    () =>
      buildChatInputGoalStatus({
        providerGoal: activeProvider === "codex" ? activeProviderGoal : null,
      }),
    [activeProvider, activeProviderGoal, i18n.language],
  );
  const runtimeStatusItems = useMemo(() => {
    return buildChatInputRuntimeStatusItems({
      activeProvider,
      providerTimeoutMs,
      claudePermissionMode: effectiveClaudePermissionMode,
      claudeAllowDangerouslySkipPermissions,
      claudeSandboxEnabled,
      claudeAllowUnsandboxedCommands,
      claudeTaskBudgetTokens,
      claudeSettingSources,
      claudeEffort,
      claudeThinkingMode,
      claudeAgentProgressSummaries,
      claudeBinaryPath,
      codexFileAccess,
      codexNetworkAccess,
      codexApprovalPolicy,
      codexReasoningEffort,
      codexWebSearch,
      codexShowRawReasoning,
      codexReasoningSummary,
      codexReasoningSummarySupport,
      codexFastMode,
      codexBinaryPath,
    });
  }, [
    activeProvider,
    claudeAllowDangerouslySkipPermissions,
    claudeAgentProgressSummaries,
    claudeAllowUnsandboxedCommands,
    claudeEffort,
    claudeBinaryPath,
    claudeSandboxEnabled,
    claudeSettingSources,
    claudeTaskBudgetTokens,
    claudeThinkingMode,
    codexApprovalPolicy,
    codexFastMode,
    codexReasoningEffort,
    codexNetworkAccess,
    codexBinaryPath,
    codexReasoningSummary,
    codexFileAccess,
    codexShowRawReasoning,
    codexReasoningSummarySupport,
    codexWebSearch,
    effectiveClaudePermissionMode,
    providerTimeoutMs,
    i18n.language,
  ]);
  const providerModeStatus =
    useMemo<PromptInputProviderModeStatus | null>(() => {
      if (activeProvider === "claude-code") {
        return {
          providerLabel: "Claude",
          providerId: "claude-code",
          ...resolveClaudeProviderModePresentation({
            settings: {
              claudePermissionMode,
              claudeAllowDangerouslySkipPermissions,
              claudeSandboxEnabled,
              claudeAllowUnsandboxedCommands,
            },
          }),
        };
      }

      if (activeProvider === "codex") {
        return {
          providerLabel: "Codex",
          providerId: "codex",
          ...resolveCodexProviderModePresentation({
            settings: {
              codexFileAccess,
              codexApprovalPolicy,
              codexNetworkAccess,
              codexWebSearch,
            },
          }),
        };
      }

      if (activeProvider === "cursor") {
        return {
          providerLabel: "Cursor",
          providerId: "cursor",
          ...resolveCursorProviderModePresentation({
            settings: { cursorApprovalMode },
          }),
        };
      }

      if (activeProvider === "kiro") {
        return {
          providerLabel: "Kiro",
          providerId: "kiro",
          ...resolveKiroProviderModePresentation({
            settings: { kiroApprovalMode },
          }),
        };
      }

      if (activeProvider === "opencode") {
        return {
          providerLabel: "OpenCode",
          providerId: "opencode",
          ...resolveOpenCodeProviderModePresentation({
            settings: { opencodeApprovalMode },
          }),
        };
      }

      return null;
    }, [
      activeProvider,
      claudeAllowDangerouslySkipPermissions,
      claudeAllowUnsandboxedCommands,
      claudePermissionMode,
      claudeSandboxEnabled,
      codexApprovalPolicy,
      codexFileAccess,
      codexNetworkAccess,
      codexWebSearch,
      cursorApprovalMode,
      kiroApprovalMode,
      opencodeApprovalMode,
    ]);
  const activeProviderModePresetId =
    useMemo<ProviderModePresetId | null>(() => {
      if (activeProvider === "claude-code") {
        return detectClaudeProviderModePreset({
          settings: {
            claudePermissionMode,
            claudeAllowDangerouslySkipPermissions,
            claudeSandboxEnabled,
            claudeAllowUnsandboxedCommands,
          },
        });
      }

      if (activeProvider === "codex") {
        return detectCodexProviderModePreset({
          settings: {
            codexFileAccess,
            codexApprovalPolicy,
            codexNetworkAccess,
            codexWebSearch,
          },
        });
      }

      if (activeProvider === "cursor") {
        return detectCursorProviderModePreset({
          settings: { cursorApprovalMode },
        });
      }

      if (activeProvider === "kiro") {
        return detectKiroProviderModePreset({
          settings: { kiroApprovalMode },
        });
      }

      if (activeProvider === "opencode") {
        return detectOpenCodeProviderModePreset({
          settings: { opencodeApprovalMode },
        });
      }

      return null;
    }, [
      activeProvider,
      claudeAllowDangerouslySkipPermissions,
      claudeAllowUnsandboxedCommands,
      claudePermissionMode,
      claudeSandboxEnabled,
      codexApprovalPolicy,
      codexFileAccess,
      codexNetworkAccess,
      codexWebSearch,
      cursorApprovalMode,
      kiroApprovalMode,
      opencodeApprovalMode,
    ]);
  const providerModePresets = useMemo(() => {
    if (activeProvider === "claude-code") {
      return CLAUDE_PROVIDER_MODE_PRESETS;
    }
    if (activeProvider === "codex") {
      return CODEX_PROVIDER_MODE_PRESETS;
    }
    if (activeProvider === "cursor") {
      return CURSOR_PROVIDER_MODE_PRESETS;
    }
    if (activeProvider === "kiro") {
      return KIRO_PROVIDER_MODE_PRESETS;
    }
    if (activeProvider === "opencode") {
      return OPENCODE_PROVIDER_MODE_PRESETS;
    }
    return EMPTY_PROVIDER_MODE_PRESETS;
  }, [activeProvider]);
  const onProviderModeSelect = useMemo(
    () => (presetId: ProviderModePresetId) =>
      updateModelRuntimePreference({
        providerId: activeProvider,
        model: activeModel,
        patch: { mode: presetId },
      }),
    [activeModel, activeProvider, updateModelRuntimePreference],
  );

  useEffect(() => {
    let cancelled = false;

    if (!providerSupportsNativeCommandCatalog({ providerId: activeProvider })) {
      const nextCatalog = getInitialProviderCommandCatalog({
        providerId: activeProvider,
      });
      setProviderCommandCatalog(nextCatalog);
      setCachedProviderCommandCatalog({
        providerId: activeProvider,
        cwd: workspaceCwd,
        accountProfileId: commandAccountId,
        catalog: nextCatalog,
      });
      return () => {
        cancelled = true;
      };
    }

    const getCommandCatalog = window.api?.provider?.getCommandCatalog;
    if (!getCommandCatalog) {
      const nextCatalog: ProviderCommandCatalogState = {
        providerId: activeProvider,
        status: "error",
        commands: [],
        detail: i18n.t("session:chatInput.detail"),
      };
      setProviderCommandCatalog(nextCatalog);
      setCachedProviderCommandCatalog({
        providerId: activeProvider,
        cwd: workspaceCwd,
        accountProfileId: commandAccountId,
        catalog: nextCatalog,
      });
      return () => {
        cancelled = true;
      };
    }

    const loadingCatalog: ProviderCommandCatalogState = {
      providerId: activeProvider,
      status: "loading",
      commands: [],
      detail: i18n.t("session:chatInput.detail2", { value1: getProviderLabel({ providerId: activeProvider }) }),
    };
    setProviderCommandCatalog(loadingCatalog);
    setCachedProviderCommandCatalog({
      providerId: activeProvider,
      cwd: workspaceCwd,
      accountProfileId: commandAccountId,
      catalog: loadingCatalog,
    });

    const runtimeOptions = buildCommandCatalogRuntimeOptions({
      activeProvider,
      claudeSettingSources,
      claudeBinaryPath,
    });

    void getCommandCatalog({
      providerId: activeProvider,
      cwd: workspaceCwd,
      runtimeOptions: { ...runtimeOptions, ...accountOptions },
    })
      .then((response) => {
        if (cancelled) {
          return;
        }
        const nextCatalog = toProviderCommandCatalogState({
          providerId: activeProvider,
          response,
        });
        setProviderCommandCatalog(nextCatalog);
        setCachedProviderCommandCatalog({
          providerId: activeProvider,
          cwd: workspaceCwd,
          accountProfileId: commandAccountId,
          catalog: nextCatalog,
        });
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        const nextCatalog = toProviderCommandCatalogState({
          providerId: activeProvider,
          error,
        });
        setProviderCommandCatalog(nextCatalog);
        setCachedProviderCommandCatalog({
          providerId: activeProvider,
          cwd: workspaceCwd,
          accountProfileId: commandAccountId,
          catalog: nextCatalog,
        });
      });

    return () => {
      cancelled = true;
    };
    // Deps are deliberately limited to inputs that can change the native
    // command catalog. Every re-run spawns a `claude` subprocess that
    // reconnects all MCP servers, so re-running on model / effort / thinking /
    // permission / sandbox changes used to duplicate remote connector
    // handshakes (Figma, Slack) around the first message of a session.
  }, [
    activeProvider,
    commandAccountId,
    accountOptions,
    claudeBinaryPath,
    claudeSettingSources,
    providerCommandCatalogRefreshNonce,
    workspaceCwd,
  ]);

  const commandPalette = useMemo(
    () =>
      buildCommandPaletteItems({
        provider: activeProvider,
        providerCommandCatalog,
      }),
    [activeProvider, providerCommandCatalog],
  );
  const skillPalette = useMemo(
    () =>
      getEffectiveSkillEntries({
        skills: skillCatalog.skills,
        providerId: activeProvider,
      }),
    [activeProvider, skillCatalog.skills],
  );
  const deferredCommandPaletteItems = useDeferredValue(commandPalette.items);
  const deferredSkillPalette = useDeferredValue(skillPalette);

  const { reviewModelOptions, preferredReviewModelKey, handleLocalChangeReview } =
    useReviewTaskControls({ activeTaskId, activeProvider, modelOptions, sendUserMessage });

  useEffect(() => {
    if (!skillsEnabled) {
      return;
    }
    const targetPath = workspaceCwd ?? null;
    if (skillCatalog.workspacePath === targetPath) {
      if (skillCatalog.status === "loading") {
        return;
      }
      const fetchedAtMs = skillCatalog.fetchedAt
        ? Date.parse(skillCatalog.fetchedAt)
        : 0;
      if (skillCatalog.status === "ready") {
        const CATALOG_TTL_MS = 5 * 60 * 1000;
        if (Date.now() - fetchedAtMs < CATALOG_TTL_MS) {
          return;
        }
      }
      if (skillCatalog.status === "error") {
        const ERROR_RETRY_TTL_MS = 30 * 1000;
        if (Date.now() - fetchedAtMs < ERROR_RETRY_TTL_MS) {
          return;
        }
      }
    }
    void refreshSkillCatalog({ workspacePath: targetPath });
  }, [
    refreshSkillCatalog,
    skillsEnabled,
    skillCatalog.status,
    skillCatalog.workspacePath,
    skillCatalog.fetchedAt,
    workspaceCwd,
  ]);

  return (
    <ChatInputComposer
      isEmpty={isEmpty}
      activeTaskId={activeTaskId}
      windowShortcutsEnabled={windowShortcutsEnabled}
      activeProvider={activeProvider}
      workspaceCwd={workspaceCwd}
      providerSelectionTarget={providerSelectionTarget}
      accountProfileId={commandAccountId}
      isTurnActive={isTurnActive}
      managedTaskOwner={managedTaskOwner}
      sourceContexts={activeTask?.sourceContexts ?? []}
      currentPrUrl={currentPrUrl}
      currentPrHeadSha={currentPrHeadSha}
      onRemoveSourceContext={(sourceId) => {
        useAppStore
          .getState()
          .removeTaskSourceContext({ taskId: activeTaskId, sourceId });
      }}
      onClearSourceContexts={() => {
        useAppStore
          .getState()
          .clearTaskSourceContexts({ taskId: activeTaskId });
      }}
      onRefreshPrContext={() => dispatchTopBarPrAction("attach-context")}
      canTakeOverManagedTask={canTakeOverManagedTask}
      onTakeOverManagedTask={() => {
        void useAppStore
          .getState()
          .takeOverTask({ taskId: activeTaskId })
          .then((result) => {
            if (!result.ok) {
              toast.error(i18n.t("session:chatInput.copy"), {
                description: result.message,
              });
              return;
            }
            if (result.craneReceiptPending) {
              toast.info(i18n.t("session:chatInput.copy2"), {
                description:
                  i18n.t("session:chatInput.description"),
              });
            }
          });
      }}
      selectedModelOption={selectedModelOption}
      modelOptions={pickerModelOptions}
      accountModelOptions={accountModelOptions}
      modelCatalogs={providerModelCatalogs.catalogs}
      onRefreshModelCatalogs={providerModelCatalogs.refresh}
      modelShortcutKeys={normalizedModelShortcutKeys}
      modelShortcutEfforts={normalizedModelShortcutEfforts}
      commandPaletteItems={deferredCommandPaletteItems}
      commandPaletteProviderNote={commandPalette.providerNote}
      skillsEnabled={skillsEnabled}
      skillsAutoSuggest={skillsAutoSuggest}
      skillPaletteItems={deferredSkillPalette}
      providerModeStatus={providerModeStatus}
      providerModePresets={providerModePresets}
      activeProviderModePresetId={activeProviderModePresetId}
      goalStatus={goalStatus}
      onProviderModeSelect={onProviderModeSelect}
      runtimeStatusItems={runtimeStatusItems}
      effortLabel={effortLabel}
      effortValue={effortValue}
      reviewModelOptions={reviewModelOptions}
      preferredReviewModelKey={preferredReviewModelKey}
      onLocalChangeReview={handleLocalChangeReview}
      onModelSelect={({ selection, effort, fastMode: nextFastMode }) => {
        if (selection.isAuto) {
          updatePromptDraft({
            taskId: providerSelectionTarget,
            patch: {
              runtimeOverrides: buildAutoRoutingSelectionOverrides({
                runtimeOverrides: promptDraftRuntimeOverrides,
              }),
            },
          });
          return;
        }
        const accountSwitch = accountSwitchForSelection({ option: selection, selection: accountOptions, profiles: accountProfiles, remembered: readRememberedSubscriptionAccounts() });
        if (accountSwitch) updateSettings({ patch: accountSwitch });
        const nextModel = normalizeModelSelection({
          value: selection.model,
          fallback: getDefaultModelForProvider({
            providerId: selection.providerId,
          }),
        });
        setTaskProvider({
          taskId: providerSelectionTarget,
          provider: selection.providerId,
        });
        updatePromptDraft({
          taskId: providerSelectionTarget,
          patch: {
            runtimeOverrides: buildModelSelectionRuntimeOverrides({
              runtimeOverrides: promptDraftRuntimeOverrides,
              settings: selectEffectiveSettings(useAppStore.getState()),
              providerId: selection.providerId,
              model: nextModel,
              effort: resolveModelShortcutEffort({
                shortcutKey: selection.key,
                effort,
              }),
            }),
          },
        });
        if (selection.providerId === "claude-code") {
          const shortcutEffort = resolveModelShortcutEffort({
            shortcutKey: selection.key,
            effort,
          });
          if (
            shortcutEffort &&
            CLAUDE_EFFORT_OPTIONS.some(
              (option) => option.value === shortcutEffort,
            )
          ) {
            updateModelRuntimePreference({
              providerId: selection.providerId,
              model: nextModel,
              patch: { effort: shortcutEffort },
            });
          }
          return;
        }
        if (selection.providerId === "codex") {
          // Some Codex models accept a narrower effort scale than others
          // (e.g. GPT-5.6 Luna has no "Ultra") — clamp so switching models
          // never leaves an unsupported effort selected.
          const shortcutEffort = resolveModelShortcutEffort({
            shortcutKey: selection.key,
            effort,
          });
          if (shortcutEffort || nextFastMode !== undefined) {
            updateModelRuntimePreference({
              providerId: selection.providerId,
              model: nextModel,
              patch: {
                ...(shortcutEffort
                  ? {
                      effort: clampCodexEffortToModel({
                        model: nextModel,
                        effort: shortcutEffort as typeof codexReasoningEffort,
                      }),
                    }
                  : {}),
                ...(nextFastMode === undefined
                  ? {}
                  : { fastMode: nextFastMode }),
              },
            });
          }
          return;
        }
        if (
          (selection.providerId === "kiro" ||
            selection.providerId === "opencode") &&
          effort
        ) {
          updateModelRuntimePreference({
            providerId: selection.providerId,
            model: nextModel,
            patch: { effort },
          });
        }
      }}
      fastMode={activeProvider === "codex" ? codexFastMode : undefined}
      onFastModeChange={
        activeProvider === "codex"
          ? (enabled) => {
              updateModelRuntimePreference({
                providerId: activeProvider,
                model: activeModel,
                patch: { fastMode: enabled },
              });
            }
          : undefined
      }
      thinkingMode={
        activeProvider === "claude-code" ? claudeThinkingMode : undefined
      }
      onThinkingModeChange={
        activeProvider === "claude-code"
          ? (value) => updateSettings({ patch: { claudeThinkingMode: value } })
          : undefined
      }
    />
  );
}

export function ChatInput() {
  useTranslation();
  return <BaseChatInput />;
}
