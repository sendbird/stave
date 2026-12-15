import { getPendingWorkspaceCheckouts, withoutPendingWorkspaceRegistrations, withoutPendingWorkspaceRows } from "@/store/workspace-creation-progress";
import { normalizeDismissedFeatureTips } from "@/lib/feature-tips";
import { normalizeUsageLimitPauses } from "@/store/task-work-pause";
import { createRestartPendingTasksCapture, InterruptedTaskSchema, normalizeRestartRecovery } from "@/store/restart-continuation";
import { applyAppLocale, normalizeAppLocale } from "@/i18n";
import { normalizeAccountsOnboarding } from "@/lib/providers/accounts-onboarding";
import { normalizeRoutingDecision } from "@/lib/providers/routing-decision";
import { normalizeAppShortcutKeys } from "@/lib/app-shortcuts";
import { normalizeMyStandards } from "@/lib/agents/standards";
import {
  normalizePersistedCompareRuns,
  pruneCompareRunHistory,
} from "@/lib/compare-runs";
import { normalizeCraneConnectorSettings } from "@/lib/crane-connector/types";
import { normalizeInlineRenderNetworkPolicy } from "@/lib/inline-render/inline-render";
import {
  normalizeWorkspaceSettleAfterDays,
  normalizeWorkspaceSettlementMap,
} from "@/lib/bridge/workspace-settlement";
import { normalizeJiraConnectorSettings } from "@/lib/jira-connector/types";
import { normalizeTrackerIssuesSettings } from "@/lib/tracker-issues/settings";
import {
  mergeWorkspaceActivityStamps,
  pruneWorkspaceActivityStamps,
} from "@/lib/bridge/workspace-activity";
import {
  normalizeNotificationSoundMode,
  normalizeNotificationSoundPreset,
  normalizeNotificationSoundVolume,
} from "@/lib/notifications/notification-sound";
import { normalizePromptCommentShortcut } from "@/lib/prompt-comment-shortcuts";
import { normalizeModelRuntimePreferences } from "@/lib/providers/model-runtime-preferences";
import { normalizeModelVisibility } from "@/lib/providers/model-visibility";
import {
  normalizeModelShortcutEfforts,
  normalizeModelShortcutKeys,
} from "@/lib/providers/model-shortcuts";
import {
  normalizeResponseStylePrompt,
  normalizeWorkspaceTurnSummaryPrompt,
} from "@/lib/providers/prompt-defaults";
import {
  normalizePromptEnhancementExemplars,
  normalizePromptEnhancementDepth,
  normalizePromptEnhancementStyleProfile,
} from "@/lib/providers/prompt-enhancement-context";
import {
  migrateLegacyTurnSummaryModels,
  normalizeAuxInferenceDefault,
  normalizeAuxiliaryInferencePolicy,
} from "@/lib/providers/auxiliary-inference-policy";
import {
  isAutoModelId,
  upgradeSettingsScopedClaudeModel,
} from "@/lib/providers/model-catalog";
import { migrateSettingsModelDefaults } from "@/lib/providers/settings-model-migration";
import { normalizeTrustedToolEntries } from "@/lib/providers/trusted-tools";
import { normalizeReviewTaskSettings } from "@/lib/reviews/review-task";
import { normalizeSteerQueueEnterAction } from "@/lib/steer-queue-shortcuts";
import { normalizePersistedMacros } from "@/lib/macros/normalize";
import { restoreCustomAgents } from "@/lib/agents/library";
import { normalizePersistedTaskPresets } from "@/lib/task-presets";
import {
  DEFAULT_TERMINAL_FONT_FAMILY,
  LEGACY_TERMINAL_FONT_FAMILY,
} from "@/lib/terminal/defaults";
import {
  applyCustomTheme,
  applyFontOverrides,
  applyThemeClass,
  applyThemeOverrides,
  applyUiDensity,
  findCustomThemeById,
  resolveDarkModeForTheme,
} from "@/lib/themes";
import {
  DEFAULT_VISUAL_COMMENT_SHORTCUT,
  normalizeVisualCommentShortcut,
} from "@/lib/visual-comment-shortcuts";
import { normalizeComposerControlPlacements } from "@/lib/composer-controls";
import { normalizeWorkspaceInformationSectionVisibility } from "@/lib/workspace-information-sections";
import { normalizeKickoffSourceConfigs } from "@/lib/workspace-kickoff";
import { validateProfile } from "@/lib/providers/auto-routing-profile";
import {
  defaultSettings,
  normalizeCursorApprovalMode,
  normalizeCursorEffort,
  normalizeCursorMode,
  normalizeKiroApprovalMode,
  normalizeOpenCodeApprovalMode,
  normalizeOpenCodeEffort,
  normalizeKiroEffort,
  normalizePersistedLensSettings,
  normalizeReasoningExpansionMode,
  normalizeSidebarNavView,
  normalizeBridgeBoardLayout,
  normalizeTurnActivityPlacement,
  normalizeComposerLayoutMode,
  normalizeConversationWidth,
  normalizeEditorHtmlViewMode,
  normalizeUiDensity,
  type AppSettings,
} from "@/store/app-settings";
import { normalizeAppActiveSurface } from "@/store/app-surface";
import {
  createCoalescedPersistStorage,
  type CoalescedPersistStorage,
} from "@/store/app-store-persist-storage";
import type { AppState } from "@/store/app-store.types";
import { buildRecentTimestamp } from "@/store/chat-state-helpers";
import { normalizeProviderTimeoutMs } from "@/store/editor.utils";
import { normalizeLayoutState } from "@/store/layout.utils";
import {
  cloneRecentRepositoryState,
  captureCurrentRepositoryState,
  normalizeCurrentRepositoryState,
  normalizeRepositoryDisplayName,
  normalizeRepositoryWorkspaceInitCommand,
  normalizeRecentRepositoryStates,
} from "@/store/repository.utils";
import {
  normalizeClaudeSettingSources,
  normalizeClaudeTaskBudgetTokens,
  normalizeCodexApprovalPolicy,
} from "@/store/provider-runtime-options";

const APP_STORE_KEY = "stave-store";

export function normalizeSharedSkillsHomeSetting(value?: string | null) {
  return value?.trim() ?? "";
}

/**
 * Settles a stored model for a provider whose default is `auto`.
 *
 * Those providers advertise their own auto model, and the catalog exposes it
 * as the single `auto` row, so an id from that family is stored as `auto`.
 */
export function normalizeAutoDefaultProviderModel(args: {
  value: unknown;
  fallback: string;
}) {
  const trimmed = typeof args.value === "string" ? args.value.trim() : "";
  if (!trimmed) {
    return args.fallback;
  }
  return isAutoModelId({ model: trimmed }) ? "auto" : trimmed;
}

type CapturedRepositoryInputs = Parameters<
  typeof captureCurrentRepositoryState
>[0];

/**
 * How long a captured `recentRepositories` value is reused while its inputs
 * stay reference-equal. The capture stamps the current repository with
 * `lastOpenedAt: now`, so without reuse every store update would produce a
 * new value and defeat the persist write skip; refreshing it once a minute
 * keeps that stamp as fresh as the persisted snapshot needs.
 */
const CAPTURED_REPOSITORIES_REUSE_MS = 60_000;

function createCapturedRepositoriesMemo() {
  let lastInputs: CapturedRepositoryInputs | null = null;
  let lastResult: ReturnType<typeof captureCurrentRepositoryState> | null =
    null;
  let lastCapturedAt = 0;
  return (inputs: CapturedRepositoryInputs) => {
    const now = Date.now();
    if (
      lastInputs &&
      lastResult &&
      now - lastCapturedAt < CAPTURED_REPOSITORIES_REUSE_MS &&
      (Object.keys(inputs) as Array<keyof CapturedRepositoryInputs>).every(
        (key) => Object.is(inputs[key], lastInputs?.[key]),
      )
    ) {
      return lastResult;
    }
    lastInputs = inputs;
    lastResult = captureCurrentRepositoryState(inputs);
    lastCapturedAt = now;
    return lastResult;
  };
}

function persistedQueueReleases(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] =>
    typeof entry[1] === "number" && Number.isFinite(entry[1]) && entry[1] >= 0,
  ));
}

const appStorePersistStorages = new Set<CoalescedPersistStorage<unknown>>();

/**
 * Writes any app-store snapshot still waiting in the persist debounce window.
 * Call it on quit/unload paths and in tests that read `localStorage` right
 * after a store update. Returns `false` when a write failed; the snapshot then
 * stays pending for the next flush.
 */
export function flushAppStorePersistence() {
  let flushed = true;
  appStorePersistStorages.forEach((storage) => {
    flushed = storage.flush() && flushed;
  });
  return flushed;
}

/**
 * Quit flush: writes the app-store snapshot, then awaits the other stores.
 * Resolves `false` when the app-store write failed so the caller reports a
 * failed flush to main (which keeps the quit confirmation path) instead of a
 * success that would lose the settings. Rejects when `flushStores` rejects.
 */
export async function flushPersistenceForQuit(args: {
  flushStores: () => Promise<unknown>;
  flushAppStore?: () => boolean;
}): Promise<boolean> {
  const appStoreFlushed = (args.flushAppStore ?? flushAppStorePersistence)();
  await args.flushStores();
  if (!appStoreFlushed) {
    console.error("[persistence] app store write failed during quit flush");
  }
  return appStoreFlushed;
}

export function createAppStorePersistenceOptions() {
  const captureRecentRepositories = createCapturedRepositoriesMemo();
  const captureRestartPendingTasks = createRestartPendingTasksCapture();
  let releaseSource: AppState["restoredQueueReleasedByTask"] | undefined;
  let releases: Record<string, number> = {};
  const captureQueueReleases = (current: AppState["restoredQueueReleasedByTask"]) => {
    if (current !== releaseSource) {
      releaseSource = current;
      releases = persistedQueueReleases(current);
    }
    return releases;
  };
  const storage = createCoalescedPersistStorage<unknown>({
    getStorage: () => window.localStorage,
  });
  if (storage) {
    appStorePersistStorages.add(storage);
  }
  return {
    name: APP_STORE_KEY,
    storage,
    partialize: (state: AppState) => {
      const pending = getPendingWorkspaceCheckouts();
      const registration = pending.length ? withoutPendingWorkspaceRows(state, pending) : state;
      return {
        // Keep localStorage limited to lightweight UI/session state.
        // Project/workspace history is mirrored into SQLite so this cache is not the only durable source.
        workspaces: registration.workspaces,
        activeWorkspaceId: registration.activeWorkspaceId,
        activeAppSurface: state.activeAppSurface,
        repositoryPath: state.repositoryPath,
        recentRepositories: withoutPendingWorkspaceRegistrations(captureRecentRepositories({
          recentRepositories: state.recentRepositories,
          repositoryPath: state.repositoryPath,
          repositoryName: state.repositoryName,
          defaultBranch: state.defaultBranch,
          workspaces: registration.workspaces,
          activeWorkspaceId: registration.activeWorkspaceId,
          workspaceBranchById: registration.workspaceBranchById,
          workspacePathById: registration.workspacePathById,
          workspaceDefaultById: registration.workspaceDefaultById,
          workspaceLastActiveAtById: registration.workspaceLastActiveAtById,
        }), pending),
        defaultBranch: state.defaultBranch,
        workspaceBranchById: registration.workspaceBranchById,
        workspacePathById: registration.workspacePathById,
        workspaceDefaultById: registration.workspaceDefaultById,
        workspaceLastActiveAtById: registration.workspaceLastActiveAtById,
        workspaceSettlementById: state.workspaceSettlementById,
        compareRunsById: state.compareRunsById,
        isDarkMode: state.isDarkMode,
        draftProvider: state.draftProvider,
        layout: state.layout,
        settings: state.settings,
        usageLimitPauseByTask: state.usageLimitPauseByTask,
        restoredQueueReleasedByTask: captureQueueReleases(state.restoredQueueReleasedByTask),
        restartRecovery: state.restartRecovery,
        restartPendingTasks: captureRestartPendingTasks(state),
        repositoryName: state.repositoryName,
      };
    },
    onRehydrateStorage: () => (state?: AppState) => {
      if (!state) {
        return;
      }
      state.usageLimitPauseByTask = normalizeUsageLimitPauses(state.usageLimitPauseByTask);
      state.restoredQueueReleasedByTask = persistedQueueReleases(state.restoredQueueReleasedByTask);
      state.restartRecovery = normalizeRestartRecovery(state.restartRecovery);
      state.restartPendingTasks = (Array.isArray(state.restartPendingTasks) ? state.restartPendingTasks : []).flatMap(item => { const parsed = InterruptedTaskSchema.safeParse(item); return parsed.success ? [parsed.data] : []; });
      // temporary-migration: bridge-names
      const saved = state.settings as AppSettings & { sidebarShowFleetView?: boolean; fleetBoardLayout?: unknown };
      if (saved?.sidebarShowFleetView !== undefined) {
        saved.sidebarShowBridgeView ??= saved.sidebarShowFleetView;
        delete saved.sidebarShowFleetView;
      }
      if (saved?.fleetBoardLayout !== undefined) {
        saved.bridgeBoardLayout ??= normalizeBridgeBoardLayout(saved.fleetBoardLayout);
        delete saved.fleetBoardLayout;
      }
      const keys = saved?.appShortcutKeys as Record<string, string> | undefined;
      if (keys?.["navigation.fleet-view"] !== undefined) {
        keys["navigation.bridge-view"] ??= keys["navigation.fleet-view"];
        delete keys["navigation.fleet-view"];
      }
      if ((state.activeAppSurface?.kind as string) === "fleet-view") state.activeAppSurface = { kind: "bridge-view" };
      // end temporary-migration: bridge-names
      const persistedSettings = state.settings;
      state.activeAppSurface = normalizeAppActiveSurface(
        state.activeAppSurface,
      );
      // Merge with defaultSettings so newly added fields are never undefined
      // for users whose persisted state pre-dates those fields.
      state.settings = {
        ...defaultSettings,
        ...persistedSettings,
      };
      state.settings.restartContinuation = ["ask", "automatically", "never"].includes(state.settings.restartContinuation)
        ? state.settings.restartContinuation : "ask";
      state.settings.notificationActionsEnabled = typeof state.settings.notificationActionsEnabled === "boolean"
        ? state.settings.notificationActionsEnabled : true;
      delete (
        state.settings as AppSettings & {
          appShellMode?: unknown;
        }
      ).appShellMode;
      // temporary-migration: strip-task-checkpoints
      // Turn snapshots replaced the per-task HEAD checkpoint; drop the saved map.
      delete (state as AppState & { taskCheckpointById?: unknown }).taskCheckpointById;
      // end temporary-migration: strip-task-checkpoints
      // Migrate legacy fastModeVisible → per-provider fields.
      const raw = state.settings as any;
      state.settings.craneConnector = normalizeCraneConnectorSettings(
        raw.craneConnector,
      );
      state.settings.jiraConnector = normalizeJiraConnectorSettings(
        raw.jiraConnector,
      );
      state.settings.trackerIssues = normalizeTrackerIssuesSettings(
        raw.trackerIssues,
      );
      state.compareRunsById = pruneCompareRunHistory({
        runsById: normalizePersistedCompareRuns({
          runsById: state.compareRunsById,
          now: buildRecentTimestamp(),
        }),
      });
      state.settings.modelRuntimePreferences = normalizeModelRuntimePreferences(
        raw.modelRuntimePreferences,
      );
      state.settings.modelVisibility = normalizeModelVisibility(
        raw.modelVisibility,
      );
      state.settings.infoPanelSectionVisibility =
        normalizeWorkspaceInformationSectionVisibility(
          raw.infoPanelSectionVisibility,
        );
      state.settings.kickoffSourceConfigs = normalizeKickoffSourceConfigs(
        raw.kickoffSourceConfigs,
      );
      state.settings.showConversationTurnRail =
        typeof raw.showConversationTurnRail === "boolean"
          ? raw.showConversationTurnRail
          : defaultSettings.showConversationTurnRail;
      // Retired shortcut settings must not return when an old snapshot is read.
      const legacySettings = state.settings as unknown as Record<string, unknown>;
      delete legacySettings.showCollaborationShortcut;
      delete legacySettings.showCollaborationStatus;
      // The task-start examples toggle was never shown in Settings; the one
      // starter set is always offered now.
      delete legacySettings.showTaskStartExamples;
      state.settings.turnActivityPlacement = normalizeTurnActivityPlacement(
        raw.turnActivityPlacement,
      );
      state.settings.composerLayout = normalizeComposerLayoutMode(
        raw.composerLayout,
      );
      state.settings.conversationWidth = normalizeConversationWidth(
        raw.conversationWidth,
      );
      state.settings.editorHtmlViewMode = normalizeEditorHtmlViewMode(
        raw.editorHtmlViewMode,
      );
      state.settings.sidebarShowBridgeView =
        typeof raw.sidebarShowBridgeView === "boolean"
          ? raw.sidebarShowBridgeView
          : defaultSettings.sidebarShowBridgeView;
      state.settings.sidebarShowAgents =
        typeof raw.sidebarShowAgents === "boolean"
          ? raw.sidebarShowAgents
          : defaultSettings.sidebarShowAgents;
      state.settings.sidebarShowAiUsage =
        typeof raw.sidebarShowAiUsage === "boolean"
          ? raw.sidebarShowAiUsage
          : defaultSettings.sidebarShowAiUsage;
      state.settings.sidebarNavView = normalizeSidebarNavView(
        raw.sidebarNavView,
      );
      const storedWorkspacePins: unknown = raw.sidebarPinnedWorkspaceIds;
      state.settings.sidebarPinnedWorkspaceIds = Array.isArray(storedWorkspacePins)
        ? [...new Set(storedWorkspacePins.filter((id): id is string => typeof id === "string" && id.length > 0))]
        : defaultSettings.sidebarPinnedWorkspaceIds;
      state.settings.bridgeBoardLayout = normalizeBridgeBoardLayout(
        raw.bridgeBoardLayout,
      );
      state.settings.uiDensity = normalizeUiDensity(raw.uiDensity);
      state.settings.workQueueSettleOnMerge =
        typeof raw.workQueueSettleOnMerge === "boolean"
          ? raw.workQueueSettleOnMerge
          : defaultSettings.workQueueSettleOnMerge;
      state.settings.workQueueSettleAfterDays = normalizeWorkspaceSettleAfterDays(
        raw.workQueueSettleAfterDays === undefined
          ? defaultSettings.workQueueSettleAfterDays
          : raw.workQueueSettleAfterDays,
      );
      // `language` once held an unused free-text value ("English"); anything
      // that is not a supported locale id normalizes to the default.
      state.settings.language = normalizeAppLocale(raw.language);
      if (
        typeof persistedSettings?.terminalFontFamily === "string" &&
        persistedSettings.terminalFontFamily.trim() ===
          LEGACY_TERMINAL_FONT_FAMILY
      ) {
        state.settings.terminalFontFamily = DEFAULT_TERMINAL_FONT_FAMILY;
      }
      state.settings.developerModeEnabled =
        typeof raw.developerModeEnabled === "boolean"
          ? raw.developerModeEnabled
          : defaultSettings.developerModeEnabled;
      state.settings.notificationSoundEnabled =
        typeof raw.notificationSoundEnabled === "boolean"
          ? raw.notificationSoundEnabled
          : defaultSettings.notificationSoundEnabled;
      state.settings.nativeNotificationsEnabled =
        typeof raw.nativeNotificationsEnabled === "boolean"
          ? raw.nativeNotificationsEnabled
          : defaultSettings.nativeNotificationsEnabled;
      state.settings.notificationSoundVolume = normalizeNotificationSoundVolume(
        raw.notificationSoundVolume,
      );
      state.settings.notificationSoundPreset = normalizeNotificationSoundPreset(
        raw.notificationSoundPreset,
      );
      state.settings.notificationSoundMode = normalizeNotificationSoundMode(
        raw.notificationSoundMode,
      );
      state.settings.commandPaletteShowRecent =
        typeof raw.commandPaletteShowRecent === "boolean"
          ? raw.commandPaletteShowRecent
          : defaultSettings.commandPaletteShowRecent;
      state.settings.sharedSkillsHome = normalizeSharedSkillsHomeSetting(
        raw.sharedSkillsHome,
      );
      state.settings.commandPalettePinnedCommandIds = Array.isArray(
        raw.commandPalettePinnedCommandIds,
      )
        ? raw.commandPalettePinnedCommandIds.filter(
            (value: unknown): value is string => typeof value === "string",
          )
        : defaultSettings.commandPalettePinnedCommandIds;
      state.settings.commandPaletteHiddenCommandIds = Array.isArray(
        raw.commandPaletteHiddenCommandIds,
      )
        ? raw.commandPaletteHiddenCommandIds.filter(
            (value: unknown): value is string => typeof value === "string",
          )
        : defaultSettings.commandPaletteHiddenCommandIds;
      state.settings.commandPaletteRecentCommandIds = Array.isArray(
        raw.commandPaletteRecentCommandIds,
      )
        ? raw.commandPaletteRecentCommandIds.filter(
            (value: unknown): value is string => typeof value === "string",
          )
        : defaultSettings.commandPaletteRecentCommandIds;
      Object.assign(state.settings, normalizePersistedLensSettings(raw));
      state.settings.appShortcutKeys = normalizeAppShortcutKeys(
        raw.appShortcutKeys,
      );
      state.settings.taskPresets = normalizePersistedTaskPresets(
        raw.taskPresets,
      );
      state.settings.macros = normalizePersistedMacros(raw.macros);
      // Unreadable custom agents are kept aside as saved, never lost.
      const restoredAgents = restoreCustomAgents({
        agents: raw.customAgents,
        unreadable: raw.customAgentsUnreadable,
      });
      state.settings.customAgents = restoredAgents.agents;
      state.settings.customAgentsUnreadable = restoredAgents.unreadable;
      state.settings.myStandards = normalizeMyStandards(raw.myStandards);
      state.settings.modelShortcutKeys = normalizeModelShortcutKeys(
        raw.modelShortcutKeys,
      );
      state.settings.modelShortcutEfforts = normalizeModelShortcutEfforts(
        raw.modelShortcutEfforts,
      );
      state.settings.promptEnhancementStyleProfile =
        normalizePromptEnhancementStyleProfile(
          raw.promptEnhancementStyleProfile,
        );
      state.settings.promptEnhancementLearnFromEdits =
        typeof raw.promptEnhancementLearnFromEdits === "boolean"
          ? raw.promptEnhancementLearnFromEdits
          : defaultSettings.promptEnhancementLearnFromEdits;
      state.settings.promptEnhancementDepth = normalizePromptEnhancementDepth(
        raw.promptEnhancementDepth,
      );
      state.settings.promptEnhancementExemplars =
        normalizePromptEnhancementExemplars(raw.promptEnhancementExemplars);
      // Background AI lanes. Normalized (not merged) so every lane object
      // exists and is a stable reference after rehydrate — store selectors index
      // `auxiliaryInferencePolicy[lane]` directly and must not allocate.
      state.settings.auxiliaryInferencePolicy =
        normalizeAuxiliaryInferencePolicy(raw.auxiliaryInferencePolicy);
      state.settings.auxiliaryInferenceDefault = normalizeAuxInferenceDefault(
        raw.auxiliaryInferenceDefault,
      );
      state.settings.routingDecision = normalizeRoutingDecision(raw.routingDecision);
      // The standalone turn-summary model settings became the `turnSummary`
      // lane. Carry a user's explicit choice over once, then drop the old keys.
      if (raw.auxiliaryInferencePolicy === undefined) {
        const migratedTurnSummary = migrateLegacyTurnSummaryModels({
          primaryModel: raw.workspaceTurnSummaryPrimaryModel,
          fallbackModel: raw.workspaceTurnSummaryFallbackModel,
        });
        if (migratedTurnSummary) {
          state.settings.auxiliaryInferencePolicy = {
            ...state.settings.auxiliaryInferencePolicy,
            turnSummary: {
              ...state.settings.auxiliaryInferencePolicy.turnSummary,
              ...migratedTurnSummary,
            },
          };
        }
      }
      delete raw.workspaceTurnSummaryPrimaryModel;
      delete raw.workspaceTurnSummaryFallbackModel;
      state.settings.autoRoutingProfile = validateProfile(raw.autoRoutingProfile);
      state.settings.promptCommentShortcut = normalizePromptCommentShortcut(
        raw.promptCommentShortcut,
      );
      state.settings.steerQueueEnterAction = normalizeSteerQueueEnterAction(
        raw.steerQueueEnterAction,
      );
      state.settings.midTurnSteeringEnabled =
        typeof raw.midTurnSteeringEnabled === "boolean"
          ? raw.midTurnSteeringEnabled
          : defaultSettings.midTurnSteeringEnabled;
      state.settings.featureTipsEnabled =
        typeof raw.featureTipsEnabled === "boolean"
          ? raw.featureTipsEnabled
          : defaultSettings.featureTipsEnabled;
      state.settings.dismissedFeatureTips = normalizeDismissedFeatureTips(raw.dismissedFeatureTips);
      state.settings.externalActivityEnabled =
        typeof raw.externalActivityEnabled === "boolean"
          ? raw.externalActivityEnabled
          : defaultSettings.externalActivityEnabled;
      state.settings.blockTurnsWhenAccountLimitReached =
        typeof raw.blockTurnsWhenAccountLimitReached === "boolean"
          ? raw.blockTurnsWhenAccountLimitReached
          : defaultSettings.blockTurnsWhenAccountLimitReached;
      state.settings.accountsOnboarding = normalizeAccountsOnboarding(raw.accountsOnboarding);
      state.settings.visualCommentShortcut =
        raw.visualCommentShortcut === "mod-period"
          ? DEFAULT_VISUAL_COMMENT_SHORTCUT
          : normalizeVisualCommentShortcut(raw.visualCommentShortcut);
      state.settings.lensVisualCommentScreenshotsAsImageContext =
        typeof raw.lensVisualCommentScreenshotsAsImageContext === "boolean"
          ? raw.lensVisualCommentScreenshotsAsImageContext
          : defaultSettings.lensVisualCommentScreenshotsAsImageContext;
      state.settings.trustedTools = normalizeTrustedToolEntries(
        raw.trustedTools,
      );
      delete raw.staveModelPlanner;
      delete raw.staveModelEcosystem;
      delete raw.staveModelComplex;
      delete raw.staveModelCodeGen;
      delete raw.staveModelQuickEdit;
      delete raw.staveModelDefault;
      delete raw.stavePreprocessorModel;
      delete raw.staveSupervisorModel;
      delete raw.staveOrchestrationEnabled;
      delete raw.staveAutoClassifierModel;
      delete raw.staveAutoSupervisorModel;
      delete raw.staveAutoPlanModel;
      delete raw.staveAutoAnalyzeModel;
      delete raw.staveAutoImplementModel;
      delete raw.staveAutoQuickEditModel;
      delete raw.staveAutoGeneralModel;
      delete raw.staveAutoVerifyModel;
      delete raw.staveAutoOrchestrationMode;
      delete raw.staveAutoMaxSubtasks;
      delete raw.staveAutoMaxParallelSubtasks;
      delete raw.staveAutoAllowCrossProviderWorkers;
      delete raw.staveAutoFastMode;
      delete raw.staveAutoRoleRuntimeOverrides;
      delete raw.modelStave;
      delete raw.sidebarArtworkMode;
      delete raw.museDefaultTarget;
      delete raw.museRouterModel;
      delete raw.museChatModel;
      delete raw.musePlannerModel;
      delete raw.museRouterPrompt;
      delete raw.museChatPrompt;
      delete raw.musePlannerPrompt;
      delete raw.museAutoHandoffToTask;
      delete raw.museAllowDirectWorkspaceInfoEdits;
      // Migrate string font sizes ("base"/"lg"/"xl") to numeric pixel values.
      const _legacyFontSizeMap: Record<string, number> = {
        base: 16,
        lg: 18,
        xl: 20,
      };
      if (typeof raw.messageFontSize === "string") {
        raw.messageFontSize = _legacyFontSizeMap[raw.messageFontSize] ?? 18;
      }
      if (typeof raw.messageCodeFontSize === "string") {
        raw.messageCodeFontSize =
          _legacyFontSizeMap[raw.messageCodeFontSize] ?? 14;
      }
      // Both legacy fast-mode visibility booleans fold into the composer
      // control map, so "which prompt-input controls render" has exactly one
      // mechanism instead of a per-control flag.
      const legacyFastModeVisible =
        typeof raw.codexFastModeVisible === "boolean"
          ? (raw.codexFastModeVisible as boolean)
          : typeof raw.fastModeVisible === "boolean"
            ? (raw.fastModeVisible as boolean)
            : undefined;
      delete raw.fastModeVisible;
      delete raw.codexFastModeVisible;
      state.settings.composerControlPlacements =
        normalizeComposerControlPlacements(raw.composerControlPlacements);
      // Keyed off whether the user ever wrote the new format, not off whether
      // `fast` survived normalization: an explicit `fast: "toolbar"` is sparse
      // (it is the default), so reading the resolved map would let the stale
      // legacy flag re-hide it on every single rehydrate.
      const hasComposerControlPlacements = Object.prototype.hasOwnProperty.call(
        persistedSettings ?? {},
        "composerControlPlacements",
      );
      if (legacyFastModeVisible === false && !hasComposerControlPlacements) {
        state.settings.composerControlPlacements = {
          ...state.settings.composerControlPlacements,
          fast: "hidden",
        };
      }
      if (
        typeof raw.reasoningDefaultExpanded === "boolean" &&
        typeof persistedSettings?.reasoningExpansionMode !== "string"
      ) {
        raw.reasoningExpansionMode = raw.reasoningDefaultExpanded
          ? "auto"
          : "manual";
      }
      delete raw.reasoningDefaultExpanded;
      delete raw.codexSandboxMode;
      delete raw.codexSkipGitRepoCheck;
      delete raw.codexNetworkAccessEnabled;
      delete raw.codexPathOverride;
      delete raw.codexModelReasoningEffort;
      delete raw.codexWebSearchMode;
      delete raw.codexShowRawAgentReasoning;
      delete raw.codexSupportsReasoningSummaries;
      delete raw.codexExperimentalPlanMode;
      delete raw.codexAdditionalReadableRoots;
      delete raw.updateMode;
      delete raw.httpProxy;
      delete raw.smartSuggestions;
      delete raw.chatSendPreview;
      delete raw.thinkingPhraseAnimationStyle;
      delete raw.claudeFastModeVisible;
      delete raw.rulesPresetPrimary;
      delete raw.rulesPresetSecondary;
      delete raw.subagentsEnabled;
      delete raw.subagentsProfile;
      delete raw.reviewStrictMode;
      delete raw.reviewChecklistPreset;
      delete raw.planAutoApprove;
      state.settings.promptResponseStyle = normalizeResponseStylePrompt(
        state.settings.promptResponseStyle,
      );
      state.settings.workspaceTurnSummaryPrompt =
        normalizeWorkspaceTurnSummaryPrompt(
          typeof state.settings.workspaceTurnSummaryPrompt === "string"
            ? state.settings.workspaceTurnSummaryPrompt
            : defaultSettings.workspaceTurnSummaryPrompt,
        );
      state.settings.reviewTask = normalizeReviewTaskSettings(raw.reviewTask);
      state.settings.createPrDraftDefault =
        typeof raw.createPrDraftDefault === "boolean"
          ? raw.createPrDraftDefault
          : defaultSettings.createPrDraftDefault;
      state.settings.createPrAutoMergeEnabled =
        typeof raw.createPrAutoMergeEnabled === "boolean"
          ? raw.createPrAutoMergeEnabled
          : defaultSettings.createPrAutoMergeEnabled;
      state.settings.createPrMergeMethod =
        raw.createPrMergeMethod === "default" ||
        raw.createPrMergeMethod === "merge" ||
        raw.createPrMergeMethod === "squash" ||
        raw.createPrMergeMethod === "rebase"
          ? raw.createPrMergeMethod
          : defaultSettings.createPrMergeMethod;
      state.settings.createPrWatchEnabled =
        typeof raw.createPrWatchEnabled === "boolean"
          ? raw.createPrWatchEnabled
          : defaultSettings.createPrWatchEnabled;
      state.settings.pullRequestLongLivedBranches =
        typeof raw.pullRequestLongLivedBranches === "string"
          ? raw.pullRequestLongLivedBranches.slice(0, 2_000)
          : defaultSettings.pullRequestLongLivedBranches;
      const legacyRepositoryInitCommand = normalizeRepositoryWorkspaceInitCommand({
        value: raw.newWorkspaceInitCommand,
      });
      delete raw.newWorkspaceInitCommand;
      state.settings.codexApprovalPolicy = normalizeCodexApprovalPolicy({
        value: state.settings.codexApprovalPolicy,
      });
      state.settings.claudeTaskBudgetTokens = normalizeClaudeTaskBudgetTokens({
        value: state.settings.claudeTaskBudgetTokens,
      });
      state.settings.claudeSettingSources = normalizeClaudeSettingSources({
        value: state.settings.claudeSettingSources,
      });
      state.settings.reasoningExpansionMode = normalizeReasoningExpansionMode(
        state.settings.reasoningExpansionMode,
      );
      state.settings.inlineRenderNetworkPolicy = normalizeInlineRenderNetworkPolicy(
        state.settings.inlineRenderNetworkPolicy,
      );
      state.settings.mcpAppViewsEnabled =
        typeof raw.mcpAppViewsEnabled === "boolean"
          ? raw.mcpAppViewsEnabled
          : defaultSettings.mcpAppViewsEnabled;
      state.settings.cursorMode = normalizeCursorMode(
        state.settings.cursorMode,
      );
      state.settings.kiroEffort = normalizeKiroEffort(
        state.settings.kiroEffort,
      );
      state.settings.cursorEffort = normalizeCursorEffort(
        state.settings.cursorEffort,
      );
      state.settings.cursorFastMode =
        typeof state.settings.cursorFastMode === "boolean"
          ? state.settings.cursorFastMode
          : defaultSettings.cursorFastMode;
      state.settings.cursorApprovalMode = normalizeCursorApprovalMode(
        state.settings.cursorApprovalMode,
      );
      state.settings.kiroApprovalMode = normalizeKiroApprovalMode(
        state.settings.kiroApprovalMode,
      );
      state.settings.opencodeApprovalMode = normalizeOpenCodeApprovalMode(
        state.settings.opencodeApprovalMode,
      );
      state.settings.opencodeEffort = normalizeOpenCodeEffort(
        state.settings.opencodeEffort,
      );
      // Snapshots written before the catalog folded the auto family into a
      // single `auto` row can hold a provider auto id such as
      // `auto-smart[optimize_for=balanced]`, which no longer names a row.
      state.settings.modelCursor = normalizeAutoDefaultProviderModel({
        value: state.settings.modelCursor,
        fallback: defaultSettings.modelCursor,
      });
      state.settings.modelKiro = normalizeAutoDefaultProviderModel({
        value: state.settings.modelKiro,
        fallback: defaultSettings.modelKiro,
      });
      state.settings.modelOpenCode = normalizeAutoDefaultProviderModel({
        value: state.settings.modelOpenCode,
        fallback: defaultSettings.modelOpenCode,
      });
      state.settings.modelClaude = upgradeSettingsScopedClaudeModel({
        model: state.settings.modelClaude,
      });
      // Runs after the model/shortcut/preset normalizers above so a migration
      // rule compares against canonical values. `fromVersion` deliberately
      // reads `persistedSettings`, not the merged `state.settings`: the merge
      // backfills the marker with this build's version, which would make every
      // pre-migration snapshot look already-migrated.
      const migratedModelDefaults = migrateSettingsModelDefaults({
        fromVersion: (persistedSettings as Partial<AppSettings> | undefined)
          ?.settingsModelMigrationVersion,
        modelClaude: state.settings.modelClaude,
        modelCodex: state.settings.modelCodex,
        claudeEffort: state.settings.claudeEffort,
        codexReasoningEffort: state.settings.codexReasoningEffort,
        modelShortcutKeys: state.settings.modelShortcutKeys,
        taskPresets: state.settings.taskPresets,
      });
      state.settings.modelClaude = migratedModelDefaults.modelClaude;
      state.settings.modelCodex = migratedModelDefaults.modelCodex;
      state.settings.claudeEffort =
        migratedModelDefaults.claudeEffort as AppSettings["claudeEffort"];
      state.settings.codexReasoningEffort =
        migratedModelDefaults.codexReasoningEffort as AppSettings["codexReasoningEffort"];
      state.settings.modelShortcutKeys =
        migratedModelDefaults.modelShortcutKeys;
      state.settings.taskPresets = migratedModelDefaults.taskPresets;
      state.settings.settingsModelMigrationVersion =
        migratedModelDefaults.version;
      state.settings.providerTimeoutMs = normalizeProviderTimeoutMs({
        value: state.settings.providerTimeoutMs,
      });
      const setAutomationProviderTimeout =
        window.api?.automations?.setProviderTimeout;
      if (setAutomationProviderTimeout) {
        void setAutomationProviderTimeout({
          providerTimeoutMs: state.settings.providerTimeoutMs,
        }).catch((error) => {
          console.warn("[automations] failed to restore provider timeout", error);
        });
      }
      state.promptDraftByTask = Object.fromEntries(
        Object.entries(state.promptDraftByTask).map(([taskId, draft]) => {
          const runtimeOverrides = draft.runtimeOverrides;
          if (
            !runtimeOverrides ||
            !Object.hasOwn(runtimeOverrides, "codexExperimentalPlanMode")
          ) {
            return [taskId, draft];
          }
          const { codexExperimentalPlanMode: _unused, ...rest } =
            runtimeOverrides as typeof runtimeOverrides & {
              codexExperimentalPlanMode?: boolean;
            };
          return [taskId, { ...draft, runtimeOverrides: rest }];
        }),
      );
      state.recentRepositories = normalizeRecentRepositoryStates({
        repositories: state.recentRepositories,
      });
      const normalizedCurrentRepository = normalizeCurrentRepositoryState({
        repositoryPath: state.repositoryPath,
        repositoryName: state.repositoryName,
        defaultBranch: state.defaultBranch,
        workspaces: state.workspaces,
        activeWorkspaceId: state.activeWorkspaceId,
        workspaceBranchById: state.workspaceBranchById,
        workspacePathById: state.workspacePathById,
        workspaceDefaultById: state.workspaceDefaultById,
        workspaceLastActiveAtById: state.workspaceLastActiveAtById,
        recentRepositories: state.recentRepositories,
      });
      if (state.repositoryPath && normalizedCurrentRepository) {
        state.repositoryName = normalizeRepositoryDisplayName({
          repositoryPath: normalizedCurrentRepository.repositoryPath,
          repositoryName:
            state.repositoryName?.trim() || normalizedCurrentRepository.repositoryName,
        });
        state.defaultBranch = normalizedCurrentRepository.defaultBranch;
        state.workspaces = normalizedCurrentRepository.workspaces;
        state.activeWorkspaceId = normalizedCurrentRepository.activeWorkspaceId;
        state.workspaceBranchById =
          normalizedCurrentRepository.workspaceBranchById;
        state.workspacePathById = normalizedCurrentRepository.workspacePathById;
        state.workspaceDefaultById =
          normalizedCurrentRepository.workspaceDefaultById;
        state.workspaceLastActiveAtById = mergeWorkspaceActivityStamps(
          state.workspaceLastActiveAtById,
          normalizedCurrentRepository.workspaceLastActiveAtById,
        );
      } else if (state.repositoryPath) {
        state.workspaces = [];
        state.activeWorkspaceId = "";
        state.workspaceBranchById = {};
        state.workspacePathById = {};
        state.workspaceDefaultById = {};
      }
      // Remembered repositories carry their own stamps; fold them in so a Bridge
      // board opened before the first workspace switch still ranks correctly.
      // Then drop stamps for workspaces nothing remembers any more: workspace
      // ids are derived from paths, so a repository removed and later re-added
      // would otherwise inherit its own year-old activity and look current.
      const knownWorkspaceIds = new Set([
        ...state.workspaces.map((workspace) => workspace.id),
        ...state.recentRepositories.flatMap((repository) =>
          repository.workspaces.map((workspace) => workspace.id),
        ),
      ]);
      state.workspaceLastActiveAtById = pruneWorkspaceActivityStamps({
        current: mergeWorkspaceActivityStamps(
          state.workspaceLastActiveAtById,
          ...state.recentRepositories.map(
            (repository) => repository.workspaceLastActiveAtById,
          ),
        ),
        knownWorkspaceIds,
      });
      state.workspaceSettlementById = normalizeWorkspaceSettlementMap(
        state.workspaceSettlementById,
        knownWorkspaceIds,
      );
      if (legacyRepositoryInitCommand) {
        state.recentRepositories = state.recentRepositories.map((repository) => ({
          ...cloneRecentRepositoryState(repository),
          newWorkspaceInitCommand: normalizeRepositoryWorkspaceInitCommand({
            value: repository.newWorkspaceInitCommand || legacyRepositoryInitCommand,
          }),
        }));
      }
      state.layout = normalizeLayoutState(state.layout);
      const isDark = resolveDarkModeForTheme({
        themeMode: state.settings?.themeMode ?? "dark",
        fallback: state.isDarkMode,
      });
      state.isDarkMode = isDark;
      applyThemeClass({ enabled: isDark });
      applyAppLocale(state.settings.language);
      // Apply persisted custom theme before user overrides so cascade order
      // is correct: base → custom-theme → manual overrides.
      if (state.settings.customThemeId) {
        const theme = findCustomThemeById({
          themeId: state.settings.customThemeId,
          userThemes: state.settings.userCustomThemes,
        });
        applyCustomTheme({ theme });
      }
      applyThemeOverrides({ themeOverrides: state.settings.themeOverrides });
      applyUiDensity({ density: state.settings.uiDensity });
      applyFontOverrides({
        messageFontFamily: state.settings.messageFontFamily,
        messageMonoFontFamily: state.settings.messageMonoFontFamily,
        messageKoreanFontFamily: state.settings.messageKoreanFontFamily,
      });
    },
  };
}
