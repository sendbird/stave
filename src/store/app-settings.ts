import type { FeatureTipId } from "@/lib/feature-tips";
/**
 * Application settings contract and defaults.
 *
 * Extracted from `@/store/app.store` to keep the store file within the
 * max-lines ratchet. `app.store` re-exports the public names.
 */
import { DEFAULT_MY_STANDARDS, type MyStandards } from "@/lib/agents/standards";
import { DEFAULT_ACCOUNTS_ONBOARDING, type AccountsOnboardingSettings } from "@/lib/providers/accounts-onboarding";
import { DEFAULT_ROUTING_DECISION, type RoutingDecisionConfig } from "@/lib/providers/routing-decision";
import { TEAM_LIMITS } from "@/lib/agent-runs/resources";
import { DEFAULT_APP_LOCALE, type AppLocale } from "@/i18n/locale";
import type {
  LensAgentPresentationMode,
  LensSessionScope,
} from "@/lib/lens/lens.types";
import { normalizeLensHostList } from "@/lib/lens/lens-security";
import {
  DEFAULT_INLINE_RENDER_NETWORK_POLICY,
  type InlineRenderNetworkPolicy,
} from "@/lib/inline-render/inline-render";
import { DEFAULT_WORKSPACE_SETTLE_AFTER_DAYS } from "@/lib/bridge/workspace-settlement";
import { DEFAULT_PULL_REQUEST_WATCH_ENABLED } from "@/lib/supervision/pull-request-watch";
import { DEFAULT_LONG_LIVED_BRANCHES_TEXT } from "@/lib/pull-request-stack";
import type {
  ClaudePluginMode,
  ClaudeSettingSource,
  ProviderId,
} from "@/lib/providers/provider.types";
import {
  DEFAULT_AUX_INFERENCE_DEFAULT,
  DEFAULT_AUXILIARY_INFERENCE_POLICY,
  type AuxInferenceDefault,
  type AuxiliaryInferencePolicy,
} from "@/lib/providers/auxiliary-inference-policy";
import type { PrMergeMethod } from "@/lib/pr-status";
import {
  DEFAULT_REVIEW_TASK_SETTINGS,
  type ReviewTaskSettings,
} from "@/lib/reviews/review-task";
import type { ClaudeGuardrailId } from "@/lib/providers/provider.types";
import type { ComposerControlPlacements } from "@/lib/composer-controls";
import type { ModelRuntimePreferences } from "@/lib/providers/model-runtime-preferences";
import type { ModelVisibility } from "@/lib/providers/model-visibility";
import type { AppShortcutKeys } from "@/lib/app-shortcuts";
import { DEFAULT_APP_SHORTCUT_KEYS } from "@/lib/app-shortcuts";
import {
  normalizeModelShortcutEfforts,
  normalizeModelShortcutKeys,
  type ModelShortcutEffort,
} from "@/lib/providers/model-shortcuts";
import { SETTINGS_MODEL_MIGRATION_VERSION } from "@/lib/providers/settings-model-migration";
import {
  DEFAULT_PROMPT_COMMENT_SHORTCUT,
  type PromptCommentShortcut,
} from "@/lib/prompt-comment-shortcuts";
import {
  DEFAULT_VISUAL_COMMENT_SHORTCUT,
  type VisualCommentShortcut,
} from "@/lib/visual-comment-shortcuts";
import {
  DEFAULT_STEER_QUEUE_ENTER_ACTION,
  type SteerQueueEnterAction,
} from "@/lib/steer-queue-shortcuts";
import {
  DEFAULT_PROMPT_RESPONSE_STYLE,
  DEFAULT_PROMPT_PR_DESCRIPTION,
  DEFAULT_PROMPT_INLINE_COMPLETION,
  DEFAULT_PROMPT_WORKSPACE_TURN_SUMMARY,
} from "@/lib/providers/prompt-defaults";
import type { Macro } from "@/lib/macros/types";
import type { AgentConfig } from "@/lib/agents/schema";
import type { UnreadableAgent } from "@/lib/agents/library";
import {
  DEFAULT_PROMPT_ENHANCEMENT_DEPTH,
  type PromptEnhancementDepth,
  type PromptEnhancementExemplar,
} from "@/lib/providers/prompt-enhancement-context";
import { cloneDefaultTaskPresets, type TaskPreset } from "@/lib/task-presets";
import {
  DEFAULT_TERMINAL_FONT_FAMILY,
  DEFAULT_TERMINAL_FONT_SIZE,
} from "@/lib/terminal/defaults";
import {
  DEFAULT_NOTIFICATION_SOUND_PRESET,
  DEFAULT_NOTIFICATION_SOUND_MODE,
  DEFAULT_NOTIFICATION_SOUND_VOLUME,
  type NotificationSoundMode,
  type NotificationSoundPreset,
} from "@/lib/notifications/notification-sound";
import {
  getDefaultModelForProvider,
  listProviderIds,
} from "@/lib/providers/model-catalog";
import { DEFAULT_PROVIDER_TIMEOUT_MS } from "@/lib/providers/runtime-option-contract";
import {
  buildStarterProfile,
  DEFAULT_AUTO_ROUTING_PROFILE_ID,
  type AutoRoutingProfile,
} from "@/lib/providers/auto-routing-profile";
import type { WorkspaceInformationSectionVisibility } from "@/lib/workspace-information-sections";
import type {
  CustomThemeDefinition,
  ThemeModeName,
  ThemeOverrideValues,
} from "@/lib/themes";
import {
  DEFAULT_CRANE_CONNECTOR_SETTINGS,
  type CraneConnectorSettings,
} from "@/lib/crane-connector/types";
import {
  DEFAULT_JIRA_CONNECTOR_SETTINGS,
  type JiraConnectorSettings,
} from "@/lib/jira-connector/types";
import {
  DEFAULT_TRACKER_ISSUES_SETTINGS,
  type TrackerIssuesSettings,
} from "@/lib/tracker-issues/settings";
import {
  DEFAULT_WORKSPACE_KICKOFF_SETTINGS,
  type WorkspaceKickoffSettings,
} from "@/store/workspace-kickoff-actions";
import type { ClaudePermissionMode } from "@/types/chat";

export interface AppSettings extends WorkspaceKickoffSettings {
  claudeAccountProfileId?: string;
  codexAccountProfileId?: string;
  /**
   * Display language for Stave's own UI. User content, provider output and AI
   * responses are never translated by this setting.
   */
  language: AppLocale;
  themeMode: "light" | "dark" | "system";
  /** ID of the active custom theme preset, or `null` for the default. */
  customThemeId: string | null;
  /**
   * App-wide spacing: `regular` (default) or `compact`, which shortens rows
   * and controls and tightens spacing wherever the design system's density
   * applies. Text keeps its size.
   */
  uiDensity: UiDensity;
  /** Show the Bridge View shortcut in the left workspace sidebar. */
  sidebarShowBridgeView: boolean;
  /** Show Agents and its active agent rows in the left sidebar. */
  sidebarShowAgents: boolean;
  /** Show the AI usage shortcut in the left sidebar. */
  sidebarShowAiUsage: boolean;
  /**
   * Which of the two sidebar views is showing. The header toggle writes this
   * same key, so "the view you mostly use" and "the view you are in" are one
   * value — the sidebar reopens in whatever you last switched to.
   */
  sidebarNavView: SidebarNavView;
  sidebarPinnedWorkspaceIds: string[];
  /**
   * Bridge View's board: every open task as an agent with its subagents (the
   * default), workspace cards, or one table of every open task.
   */
  bridgeBoardLayout: BridgeBoardLayout;
  /** Work queue: settle a workspace once its PR merges after your last message. */
  workQueueSettleOnMerge: boolean;
  /** Work queue: settle after this many days without activity; `null` is off. */
  workQueueSettleAfterDays: number | null;
  /** User-installed custom theme definitions (persisted in localStorage). */
  userCustomThemes: CustomThemeDefinition[];
  themeOverrides: Record<ThemeModeName, ThemeOverrideValues>;
  chatStreamingEnabled: boolean;
  messageFontSize: number;
  messageCodeFontSize: number;
  messageFontFamily: string;
  messageMonoFontFamily: string;
  messageKoreanFontFamily: string;
  /**
   * How wide the task chat's and Tars's message column and composer may grow.
   * Each choice still steps up with the conversation surface's own width
   * (`transcript-width.ts`); this picks the scale.
   */
  conversationWidth: ConversationWidth;
  /** Zoom scale for the workspace information panel (0.8 – 1.3, default 1). */
  infoPanelScale: number;
  /** Per-section visibility overrides for the workspace information panel. */
  infoPanelSectionVisibility: WorkspaceInformationSectionVisibility;
  reasoningExpansionMode: "auto" | "manual";
  /**
   * What an agent's inline HTML page (`stave_render_html`) may load from the
   * network: anything, an allowlisted set of CDNs, or nothing.
   */
  inlineRenderNetworkPolicy: InlineRenderNetworkPolicy;
  /**
   * Show the interactive view a third-party MCP tool declares (MCP Apps UI
   * extension) in its tool row. Off keeps those rows plain text and stops
   * Codex from advertising the extension.
   */
  mcpAppViewsEnabled: boolean;
  showInterimMessages: boolean;
  /** Show the conversation turn rail beside eligible task histories. */
  showConversationTurnRail: boolean;
  /**
   * Open a run's details when it starts (the list under the composer shelf's
   * run line, or the floating card) instead of the one-line summary alone.
   * A manual toggle lasts for that run; the next run re-applies this default.
   * Off by default: the run line already says what is happening.
   */
  turnActivityExpandedByDefault: boolean;
  /**
   * Where a run's details open. The one-line run summary always sits on the
   * composer shelf; `docked` unfolds the list under it (default), `floating`
   * shows a draggable card over the message pane, and `panel` sends the
   * shelf's toggle to the Task panel's Activity tab.
   */
  turnActivityPlacement: TurnActivityPlacement;
  /**
   * Composer chrome preference. `framed` is the shipped default; `classic`
   * restores the pre-frame stack for users who want it back.
   */
  composerLayout: ComposerLayoutMode;
  /**
   * Where each prompt-input control renders: the toolbar, the `⋯` tray, or
   * nowhere. Sparse — an absent entry means "toolbar", so controls added later
   * are visible by default without a migration.
   */
  composerControlPlacements: ComposerControlPlacements;
  modelClaude: string;
  modelCodex: string;
  modelCursor: string;
  modelKiro: string;
  modelOpenCode: string;
  modelRuntimePreferences: ModelRuntimePreferences;
  /**
   * Which catalog models the model selector offers before the user expands the
   * list. Sparse — an absent entry follows the "current models only" baseline,
   * so a provider shipping a new model needs no migration here.
   */
  modelVisibility: ModelVisibility;
  /**
   * The user's own description of how they want prompts written (tone,
   * language, what to always include). Sent with every Enhance request when
   * non-empty.
   */
  promptEnhancementStyleProfile: string;
  /** Whether kept and undone rewrites are remembered as future examples. */
  promptEnhancementLearnFromEdits: boolean;
  /** How far Enhance may go: clarify the draft, or sharpen its method. */
  promptEnhancementDepth: PromptEnhancementDepth;
  /** Bounded memory of past rewrites and what the user did with them. */
  promptEnhancementExemplars: PromptEnhancementExemplar[];
  autoRoutingEnabled: boolean;
  routingDecision: RoutingDecisionConfig;
  /** Most agent turns running at once across Stave (1–16); null runs every turn without waiting. */
  globalAgentTurnLimit: number | null;
  /** How many helper Agents one Agent run can have working at once (`TEAM_LIMITS`). */
  agentRunConcurrentHelpers: number;
  /** How many helper Agents one Agent run can call in total (`TEAM_LIMITS`). */
  agentRunTotalHelpers: number;
  /** Model router: role table × stance, signals and eligible models. */
  autoRoutingProfile: AutoRoutingProfile;
  /**
   * User-configurable presets rendered in the preset bar between the task
   * tab strip and the chat panel. Each preset either seeds a new task with a
   * fixed provider + model, or launches a native CLI session.
   */
  taskPresets: TaskPreset[];
  /**
   * Saved composer snippets. Selecting one expands its body into the current
   * draft and may pin a per-turn model + effort override.
   */
  macros: Macro[];
  /**
   * Custom agents: saved agent definitions the user made or duplicated.
   * Built-in agents live in code and repository agents in files, so only
   * these are saved. See `src/lib/agents/library.ts`.
   */
  customAgents: AgentConfig[];
  /** Saved custom agents this version could not read, kept as saved. */
  customAgentsUnreadable: UnreadableAgent[];
  /** Personal instructions added to every agent run; see `src/lib/agents/standards.ts`. */
  myStandards: MyStandards;
  trustedTools: string[];
  skillsEnabled: boolean;
  skillsAutoSuggest: boolean;
  sharedSkillsHome: string;
  commandPaletteShowRecent: boolean;
  commandPalettePinnedCommandIds: string[];
  commandPaletteHiddenCommandIds: string[];
  commandPaletteRecentCommandIds: string[];
  /** Cmd/Ctrl+K shell chord bindings for navigation and panel actions. */
  appShortcutKeys: AppShortcutKeys;
  /**
   * Highest one-time settings migration applied to this snapshot. Absent on
   * snapshots written before the marker existed, which is exactly how
   * `migrateSettingsModelDefaults` recognizes a pre-migration user.
   */
  settingsModelMigrationVersion: number;
  /** Alt+1..0 prompt-model bindings, stored as `provider:model` keys. */
  modelShortcutKeys: string[];
  /** Optional per-slot effort overrides for the Alt+1..0 prompt-model bindings. */
  modelShortcutEfforts: ModelShortcutEffort[];
  /** Composer shortcut that stages the current prompt text as a comment. */
  promptCommentShortcut: PromptCommentShortcut;
  /**
   * Which key (Enter or Tab) steers vs queues during an active turn's
   * steer-or-queue composer mode. The other key always does the opposite —
   * neither is a fallback for the other.
   */
  steerQueueEnterAction: SteerQueueEnterAction;
  /**
   * Whether mid-turn steering is offered to the user at all. Previously this
   * was solely gated by the `STAVE_ENABLE_MID_TURN_STEERING` env var on the
   * main process; that env var still works as a fallback (e.g. for ops/dev
   * use) but this setting is the primary, user-facing on/off switch.
   */
  midTurnSteeringEnabled: boolean;
  /** Short tips that offer optional features (steering, file checkpoints). */
  featureTipsEnabled: boolean;
  /** Tips the user closed; each stays closed. */
  dismissedFeatureTips: FeatureTipId[];
  /**
   * Activity outside Stave: read the local Claude Code and Codex transcript
   * files of sessions Stave did not start, in memory only. Off by default;
   * while off nothing is read.
   */
  externalActivityEnabled: boolean;
  /** Lens shortcut that toggles visual comment mode. */
  visualCommentShortcut: VisualCommentShortcut;
  /** When enabled, visual comment screenshots are included as provider image context. */
  lensVisualCommentScreenshotsAsImageContext: boolean;
  /** Composer reviews that run as a separate read-only task. */
  reviewTask: ReviewTaskSettings;
  /**
   * Open a Create PR pull request as a draft by default. A repository may
   * override it; the dialog's Draft switch decides each PR.
   */
  createPrDraftDefault: boolean;
  /** Queue the created ready PR for automatic merging. */
  createPrAutoMergeEnabled: boolean;
  /** Merge strategy used when automatic merging is queued. */
  createPrMergeMethod: PrMergeMethod;
  /**
   * Watch pull requests Stave opens (Create PR) or an agent opens during a
   * task turn, and wake that task when checks fail or the branch conflicts
   * with its base. A repository may override it; see
   * `isPullRequestWatchEnabled` for the one contract the host shares.
   */
  createPrWatchEnabled: boolean;
  /**
   * Long-lived branch names or `*` globs, separated by commas or lines. A PR
   * from such a branch is never a stack parent, so its children are not
   * retargeted (`src/lib/pull-request-stack.ts`).
   */
  pullRequestLongLivedBranches: string;
  terminalFontSize: number;
  terminalFontFamily: string;
  terminalCursorStyle: "block" | "bar" | "underline";
  terminalLineHeight: number;
  editorFontSize: number;
  editorFontFamily: string;
  editorWordWrap: boolean;
  editorMinimap: boolean;
  editorLineNumbers: "on" | "off" | "relative";
  editorTabSize: number;
  editorLspEnabled: boolean;
  /**
   * The on/off for AI inline completions (Settings → Editor) and the only
   * switch of the Background AI `inlineCompletion` lane.
   */
  editorAiCompletions: boolean;
  editorEslintEnabled: boolean;
  editorFormatOnSave: boolean;
  pythonLspCommand: string;
  typescriptLspCommand: string;
  diffViewMode: "unified" | "split";
  /**
   * How an HTML file opens in the editor: the rendered page or its source.
   * The editor toolbar's preview toggle writes it, so the last choice is how
   * the next HTML file opens.
   */
  editorHtmlViewMode: EditorHtmlViewMode;
  /** Auto-refresh interval (seconds) for the Source Control panel. 0 = disabled. */
  scmAutoRefreshSeconds: number;
  confirmBeforeClose: boolean;
  nativeNotificationsEnabled: boolean;
  notificationActionsEnabled: boolean;
  restartContinuation: "ask" | "automatically" | "never";
  /**
   * Minutes an agent run sign-off may wait before one batched reminder; 0 turns
   * reminders off. The first request always notifies.
   */
  runSignOffReminderMinutes: number;
  /**
   * One sound for every audible cue: a task turn finishing, and the AI waiting
   * on the user's input or approval. The notification kind decides when it
   * plays; the sound itself is configured once.
   */
  notificationSoundEnabled: boolean;
  notificationSoundVolume: number;
  notificationSoundPreset: NotificationSoundPreset;
  notificationSoundMode: NotificationSoundMode;
  /** Base64 data URL of the user-uploaded custom audio file. */
  notificationSoundCustomAudioData: string | null;
  /** Original file name of the uploaded custom audio, for display purposes. */
  notificationSoundCustomAudioName: string | null;
  /**
   * Shows diagnostic surfaces that most users never need: the Developer
   * settings section, the Local MCP request log, the status-bar resource
   * dashboard and the Claude runtime tools card. Off by default.
   */
  developerModeEnabled: boolean;
  providerDebugStream: boolean;
  providerTimeoutMs: number;
  claudeBinaryPath: string;
  /** Absolute folder the Standalone CLI overlay runs claude and codex in. */
  standaloneCliFolderPath: string;
  claudePermissionMode: ClaudePermissionMode;
  claudeAllowDangerouslySkipPermissions: boolean;
  claudeSandboxEnabled: boolean;
  claudeAllowUnsandboxedCommands: boolean;
  /** Comma/newline-delimited credential file paths denied by Claude sandbox. */
  claudeSandboxCredentialFiles: string;
  /** Comma/newline-delimited credential env names denied by Claude sandbox. */
  claudeSandboxCredentialEnvVars: string;
  /** Stave guardrails Agent-mode Claude turns stop for. All three by default; empty runs none. */
  claudeGuardrails: ClaudeGuardrailId[];
  claudeTaskBudgetTokens: number;
  /**
   * When a provider reports included account usage at 100%, block new turns
   * and background AI for that provider so extra credits are not spent.
   * In-progress turns can still finish. On by default.
   */
  blockTurnsWhenAccountLimitReached: boolean;
  /** Settings > Accounts Getting started: folded state and skipped optional steps. */
  accountsOnboarding: AccountsOnboardingSettings;
  /** Optional outbound-only Crane dispatch connector. Secrets stay in Electron main. */
  craneConnector: CraneConnectorSettings;
  /**
   * Jira Cloud tracker connector. Site, JQL, and project mappings live here;
   * the email and API token never leave the Electron main vault.
   */
  jiraConnector: JiraConnectorSettings;
  /** Issues surface defaults: view, refresh cadence, and kickoff start mode. */
  trackerIssues: TrackerIssuesSettings;
  claudeSettingSources: ClaudeSettingSource[];
  claudeEffort: "low" | "medium" | "high" | "xhigh" | "max";
  claudeThinkingMode: "adaptive" | "enabled" | "disabled";
  claudeAgentProgressSummaries: boolean;
  claudePromptSuggestions: boolean;
  claudeForwardSubagentText: boolean;
  claudeEnableFileCheckpointing: boolean;
  claudeForkSession: boolean;
  claudeStrictMcpConfig: boolean;
  claudeFastMode: boolean;
  /**
   * Allow Stave to arm the provider-native browser without an explicit
   * `@web` as a one-shot retry after a fetch or Lens page read is blocked.
   * Enabled by default; an explicitly saved opt-out is preserved.
   */
  providerBrowserBackend: "native" | "browse";
  providerBrowserAutoFallback: boolean;
  /** Opt in to attaching Chrome up front for known hosts in automatic mode. */
  providerBrowserAutoArm: boolean;
  /**
   * Attach the provider-native browser to every interactive primary turn, so
   * the agent can open the user's Chrome on its own judgment without `@web`.
   * Off by default. Unattended automation and secondary read-only runs stay
   * fail-closed regardless.
   */
  providerBrowserAlwaysOn: boolean;
  /**
   * Extra hosts, beyond Stave's built-in list, that arm the provider browser up
   * front when `providerBrowserAutoFallback` and `providerBrowserAutoArm` are on. Whitespace- or
   * comma-separated; subdomains of each entry match.
   */
  providerBrowserAutoFallbackDomains: string;
  claudeSkills: string;
  claudePluginPaths: string;
  /**
   * How plugins installed through the Claude CLI (`claude plugin install`) are
   * treated. Stave narrows Claude's `settingSources`, so it re-states the
   * enable decision itself instead of relying on the user settings layer.
   */
  claudePluginMode: ClaudePluginMode;
  /** Per-plugin overrides keyed by `<name>@<marketplace>`. */
  claudePluginOverrides: Record<string, boolean>;
  claudeAgentName: string;
  claudeFallbackModel: string;
  claudeResumeSessionAt: string;
  codexFileAccess: "read-only" | "workspace-write" | "danger-full-access";
  codexNetworkAccess: boolean;
  codexApprovalPolicy: "never" | "on-request" | "on-failure" | "untrusted";
  codexBinaryPath: string;
  codexReasoningEffort:
    "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
  codexWebSearch: "disabled" | "cached" | "live" | "indexed";
  codexAppToolApprovalMode:
    "inherit" | "auto" | "prompt" | "writes" | "approve";
  codexShowRawReasoning: boolean;
  codexReasoningSummary: "auto" | "concise" | "detailed" | "none";
  codexReasoningSummarySupport: "auto" | "enabled" | "disabled";
  codexFastMode: boolean;
  cursorBinaryPath: string;
  cursorMode: "agent" | "ask";
  /**
   * Approval autonomy for Cursor turns. Delivered as `agent acp` process flags,
   * so it applies for the whole session rather than per tool call.
   */
  cursorApprovalMode: "manual" | "guided" | "auto";
  cursorEffort: "low" | "medium" | "high" | "xhigh" | "max";
  cursorFastMode: boolean;
  kiroBinaryPath: string;
  kiroEffort: "low" | "medium" | "high" | "xhigh" | "max";
  /** Approval autonomy for Kiro turns. `auto` adds `acp --trust-all-tools`. */
  kiroApprovalMode: "manual" | "auto";
  opencodeBinaryPath: string;
  /**
   * Preferred OpenCode effort. OpenCode's levels are per-model variants, so a
   * turn sends it only when the selected model offers that level.
   */
  opencodeEffort: "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  /**
   * Approval autonomy for OpenCode turns. `manual` makes OpenCode ask before
   * every tool call; `auto` keeps OpenCode's own rules and approves its asks.
   */
  opencodeApprovalMode: "manual" | "auto";
  // ---------------------------------------------------------------------------
  // Customisable AI prompt templates (Settings → Prompts)
  // ---------------------------------------------------------------------------
  /** Response formatting guidance injected into both Claude and Codex turns. Empty = disabled. */
  promptResponseStyle: string;
  /** Prompt template for AI-generated PR descriptions. */
  promptPrDescription: string;
  /** System prompt for inline code completion. */
  promptInlineCompletion: string;
  /** Prompt template for the Information panel's automatic latest-turn summary. */
  workspaceTurnSummaryPrompt: string;
  /**
   * Per-lane policy for background ("auxiliary") model calls Stave makes on the
   * user's behalf — intent guard, turn summary, task naming, and so on. Every
   * lane is always present after normalization so store selectors can index it
   * without allocating a fallback object.
   */
  auxiliaryInferencePolicy: AuxiliaryInferencePolicy;
  /**
   * Background AI's shared "utility model": the provider and model every lane
   * uses unless `auxiliaryInferencePolicy[lane]` overrides it.
   */
  auxiliaryInferenceDefault: AuxInferenceDefault;

  // -- Lens (built-in browser) --
  /** Heuristic search: AI uses class names, text, ID to grep source files. */
  lensSourceMappingHeuristic: boolean;
  /** React _debugSource: extract file:line from React fiber (dev builds). */
  lensSourceMappingReactDebugSource: boolean;
  /** Browser session storage scope for Lens sign-in cookies and site storage. */
  lensSessionScope: LensSessionScope;
  /** How agent visual activity promotes hidden Lens sessions into the UI. */
  lensAgentPresentationMode: LensAgentPresentationMode;
  lensSiteToolsEnabled: boolean;
  /** Hosts always allowed for Lens navigation. Empty = no allowlist restriction. */
  lensAllowedHosts: string[];
  /** Hosts always blocked for Lens navigation (wins over the allowlist). */
  lensBlockedHosts: string[];
  /** Master switch for CDP-backed Lens tools (screenshot/evaluate/click/etc.). */
  lensDeveloperModeCdp: boolean;
  lensCdpLocalHostExemption: boolean;
  /** Hosts the user has approved for CDP access (per-host opt-in). */
  lensCdpApprovedHosts: string[];
}

/**
 * The two exclusive left-sidebar views.
 *
 * - `projects` — the project → workspace tree: "where do I want to go?"
 * - `work-queue` — every workspace grouped into attention lanes: "what is
 *   waiting on me?"
 *
 * Both list the same workspaces, so either one on its own is a complete way to
 * navigate; they differ only in the axis they sort by.
 */
export type SidebarNavView = "projects" | "work-queue";

export const SIDEBAR_NAV_VIEWS: readonly SidebarNavView[] = [
  "projects",
  "work-queue",
] as const;

/**
 * Where the turn activity surface lives.
 *
 * - `docked` — the shelf above the prompt input (default).
 * - `floating` — a draggable card floating over the message pane.
 * - `panel` — the right rail's Activity panel, full height.
 */
export type TurnActivityPlacement = "docked" | "floating" | "panel";

export const TURN_ACTIVITY_PLACEMENTS: readonly TurnActivityPlacement[] = [
  "docked",
  "floating",
  "panel",
] as const;

export function normalizeTurnActivityPlacement(
  value: unknown,
): TurnActivityPlacement {
  return TURN_ACTIVITY_PLACEMENTS.includes(value as TurnActivityPlacement)
    ? (value as TurnActivityPlacement)
    : "docked";
}

/**
 * Which composer chrome the session view renders.
 *
 * - `framed` — the raised input card with the turn-activity shelf above, the
 *   workspace status bar below, and the two control wings tucked in beside it.
 * - `classic` — the shipped layout: a full-measure turn-activity shelf stacked
 *   on a full-measure input card whose controls all live in the toolbar row.
 *
 * The frame needs room for both wings, so a narrow window renders `classic`
 * regardless of this setting; this is the preference, not the resolved mode.
 */
export type ComposerLayoutMode = "framed" | "classic";

export const COMPOSER_LAYOUT_MODES: readonly ComposerLayoutMode[] = [
  "framed",
  "classic",
] as const;

export type ConversationWidth = "narrow" | "default" | "wide";

export const CONVERSATION_WIDTHS: readonly ConversationWidth[] = ["narrow", "default", "wide"] as const;

export function normalizeConversationWidth(value: unknown): ConversationWidth {
  return value === "narrow" || value === "wide" ? value : "default";
}

export type EditorHtmlViewMode = "preview" | "source";

export function normalizeEditorHtmlViewMode(
  value: unknown,
): EditorHtmlViewMode {
  return value === "source" ? "source" : "preview";
}

export function normalizeComposerLayoutMode(
  value: unknown,
): ComposerLayoutMode {
  return value === "classic" ? "classic" : "framed";
}

export function normalizeReasoningExpansionMode(
  value: unknown,
): "auto" | "manual" {
  return value === "auto" ? "auto" : "manual";
}

export function normalizeCursorMode(value: unknown): AppSettings["cursorMode"] {
  return value === "ask" ? value : "agent";
}

export function normalizeCursorApprovalMode(
  value: unknown,
): AppSettings["cursorApprovalMode"] {
  // Unknown values fall back to the most conservative tier: a corrupt or
  // future-build value must never be read as "approvals off".
  return value === "guided" || value === "auto" ? value : "manual";
}

export function normalizeKiroApprovalMode(
  value: unknown,
): AppSettings["kiroApprovalMode"] {
  return value === "auto" ? "auto" : "manual";
}

export function normalizeOpenCodeApprovalMode(
  value: unknown,
): AppSettings["opencodeApprovalMode"] {
  // Unknown values fall back to asking, never to approvals off.
  return value === "auto" ? "auto" : "manual";
}

export function normalizeOpenCodeEffort(
  value: unknown,
): AppSettings["opencodeEffort"] {
  return value === "minimal" ||
    value === "low" ||
    value === "high" ||
    value === "xhigh" ||
    value === "max"
    ? value
    : "medium";
}

export function normalizeKiroEffort(value: unknown): AppSettings["kiroEffort"] {
  return value === "low" ||
    value === "high" ||
    value === "xhigh" ||
    value === "max"
    ? value
    : "medium";
}

export function normalizeCursorEffort(
  value: unknown,
): AppSettings["cursorEffort"] {
  return normalizeKiroEffort(value);
}

export function normalizeSidebarNavView(value: unknown): SidebarNavView {
  return value === "work-queue" ? "work-queue" : "projects";
}

/**
 * Bridge View's board layout: `tree` (every open task as a main agent with its
 * subagent tree, the default), `cards` (one card per workspace) or `table`
 * (one row per open task across every workspace, longest wait first).
 */
export type BridgeBoardLayout = "tree" | "cards" | "table";

export function normalizeBridgeBoardLayout(value: unknown): BridgeBoardLayout {
  return value === "cards" || value === "table" ? value : "tree";
}

export type UiDensity = "regular" | "compact";

export function normalizeUiDensity(value: unknown): UiDensity {
  return value === "compact" ? "compact" : "regular";
}

export const defaultSettings: AppSettings = {
  language: DEFAULT_APP_LOCALE,
  themeMode: "dark",
  customThemeId: null,
  uiDensity: "regular",
  sidebarShowBridgeView: true,
  sidebarShowAgents: true,
  sidebarShowAiUsage: true,
  sidebarNavView: "projects",
  sidebarPinnedWorkspaceIds: [],
  bridgeBoardLayout: "tree",
  workQueueSettleOnMerge: true,
  workQueueSettleAfterDays: DEFAULT_WORKSPACE_SETTLE_AFTER_DAYS,
  userCustomThemes: [],
  themeOverrides: {
    light: {},
    dark: {},
  },
  chatStreamingEnabled: true,
  messageFontSize: 16,
  messageCodeFontSize: 14,
  messageFontFamily: "Geist Variable",
  messageMonoFontFamily: "JetBrains Mono",
  messageKoreanFontFamily: "Pretendard Variable",
  conversationWidth: "default",
  infoPanelScale: 1,
  infoPanelSectionVisibility: {},
  reasoningExpansionMode: "manual",
  inlineRenderNetworkPolicy: DEFAULT_INLINE_RENDER_NETWORK_POLICY,
  mcpAppViewsEnabled: true,
  showInterimMessages: false,
  showConversationTurnRail: true,
  turnActivityExpandedByDefault: false,
  turnActivityPlacement: "docked",
  composerLayout: "framed",
  composerControlPlacements: {},
  modelClaude: getDefaultModelForProvider({ providerId: "claude-code" }),
  modelCodex: getDefaultModelForProvider({ providerId: "codex" }),
  modelCursor: getDefaultModelForProvider({ providerId: "cursor" }),
  modelKiro: getDefaultModelForProvider({ providerId: "kiro" }),
  modelOpenCode: getDefaultModelForProvider({ providerId: "opencode" }),
  modelRuntimePreferences: {},
  modelVisibility: {},
  promptEnhancementStyleProfile: "",
  promptEnhancementLearnFromEdits: true,
  promptEnhancementDepth: DEFAULT_PROMPT_ENHANCEMENT_DEPTH,
  promptEnhancementExemplars: [],
  autoRoutingEnabled: false,
  routingDecision: DEFAULT_ROUTING_DECISION,
  globalAgentTurnLimit: null,
  agentRunConcurrentHelpers: TEAM_LIMITS.concurrentHelpers.default,
  agentRunTotalHelpers: TEAM_LIMITS.totalHelpers.default,
  autoRoutingProfile: buildStarterProfile(DEFAULT_AUTO_ROUTING_PROFILE_ID),
  taskPresets: cloneDefaultTaskPresets(),
  macros: [],
  customAgents: [],
  customAgentsUnreadable: [],
  myStandards: DEFAULT_MY_STANDARDS,
  trustedTools: [],
  skillsEnabled: true,
  skillsAutoSuggest: true,
  sharedSkillsHome: "",
  commandPaletteShowRecent: true,
  commandPalettePinnedCommandIds: [],
  commandPaletteHiddenCommandIds: [],
  commandPaletteRecentCommandIds: [],
  appShortcutKeys: { ...DEFAULT_APP_SHORTCUT_KEYS },
  // A fresh install is already on the current defaults, so it starts fully
  // migrated and no migration rule ever runs against it.
  settingsModelMigrationVersion: SETTINGS_MODEL_MIGRATION_VERSION,
  modelShortcutKeys: normalizeModelShortcutKeys(),
  modelShortcutEfforts: normalizeModelShortcutEfforts(),
  promptCommentShortcut: DEFAULT_PROMPT_COMMENT_SHORTCUT,
  steerQueueEnterAction: DEFAULT_STEER_QUEUE_ENTER_ACTION,
  midTurnSteeringEnabled: false,
  featureTipsEnabled: true,
  dismissedFeatureTips: [],
  externalActivityEnabled: false,
  visualCommentShortcut: DEFAULT_VISUAL_COMMENT_SHORTCUT,
  lensVisualCommentScreenshotsAsImageContext: false,
  reviewTask: DEFAULT_REVIEW_TASK_SETTINGS,
  createPrDraftDefault: false,
  createPrAutoMergeEnabled: true,
  createPrMergeMethod: "default",
  createPrWatchEnabled: DEFAULT_PULL_REQUEST_WATCH_ENABLED,
  pullRequestLongLivedBranches: DEFAULT_LONG_LIVED_BRANCHES_TEXT,
  terminalFontSize: DEFAULT_TERMINAL_FONT_SIZE,
  terminalFontFamily: DEFAULT_TERMINAL_FONT_FAMILY,
  terminalCursorStyle: "block",
  terminalLineHeight: 1,
  editorFontSize: 14,
  editorFontFamily: "JetBrains Mono, monospace",
  editorWordWrap: true,
  editorMinimap: false,
  editorLineNumbers: "on" as const,
  editorTabSize: 2,
  editorLspEnabled: false,
  // Off by default: it fires on a ~100-200 ms typing pause with up to 12K
  // characters of surrounding code and no reusable prompt prefix, so on a
  // metered plan it is the one lane that can outspend the user's own turns.
  editorAiCompletions: false,
  editorEslintEnabled: false,
  editorFormatOnSave: false,
  pythonLspCommand: "",
  typescriptLspCommand: "",
  diffViewMode: "unified",
  editorHtmlViewMode: "preview",
  scmAutoRefreshSeconds: 0,
  confirmBeforeClose: true,
  nativeNotificationsEnabled: true,
  notificationActionsEnabled: true,
  restartContinuation: "ask",
  runSignOffReminderMinutes: 30,
  notificationSoundEnabled: true,
  notificationSoundVolume: DEFAULT_NOTIFICATION_SOUND_VOLUME,
  notificationSoundPreset: DEFAULT_NOTIFICATION_SOUND_PRESET,
  notificationSoundMode: DEFAULT_NOTIFICATION_SOUND_MODE,
  notificationSoundCustomAudioData: null,
  notificationSoundCustomAudioName: null,
  developerModeEnabled: false,
  providerDebugStream: false,
  providerTimeoutMs: DEFAULT_PROVIDER_TIMEOUT_MS,
  claudeBinaryPath: "",
  standaloneCliFolderPath: "",
  claudePermissionMode: "auto",
  claudeAllowDangerouslySkipPermissions: false,
  claudeSandboxEnabled: false,
  claudeAllowUnsandboxedCommands: true,
  claudeSandboxCredentialFiles: "",
  claudeSandboxCredentialEnvVars: "",
  claudeGuardrails: ["G1", "G2", "G3"],
  claudeTaskBudgetTokens: 0,
  blockTurnsWhenAccountLimitReached: true,
  accountsOnboarding: { ...DEFAULT_ACCOUNTS_ONBOARDING, skipped: [] },
  craneConnector: {
    ...DEFAULT_CRANE_CONNECTOR_SETTINGS,
    repositoryMappings: [],
  },
  jiraConnector: {
    ...DEFAULT_JIRA_CONNECTOR_SETTINGS,
    repositoryMappings: [],
  },
  trackerIssues: { ...DEFAULT_TRACKER_ISSUES_SETTINGS },
  claudeSettingSources: ["project"],
  // Matches `resolveDefaultClaudeEffortForModel` for the default model
  // (Opus 5.5). Keep the two in step when either changes.
  claudeEffort: "medium",
  claudeThinkingMode: "adaptive",
  claudeAgentProgressSummaries: false,
  claudePromptSuggestions: true,
  claudeForwardSubagentText: false,
  claudeEnableFileCheckpointing: false,
  claudeForkSession: false,
  claudeStrictMcpConfig: false,
  claudeFastMode: false,
  providerBrowserBackend: "native",
  providerBrowserAutoFallback: true,
  providerBrowserAutoArm: false,
  providerBrowserAlwaysOn: false,
  providerBrowserAutoFallbackDomains: "",
  claudeSkills: "",
  claudePluginPaths: "",
  claudePluginMode: "claude-config",
  claudePluginOverrides: {},
  claudeAgentName: "",
  claudeFallbackModel: "",
  claudeResumeSessionAt: "",
  codexFileAccess: "danger-full-access",
  codexNetworkAccess: true,
  codexApprovalPolicy: "never",
  codexBinaryPath: "",
  // Matches `resolveDefaultCodexEffortForModel` for the default model
  // (GPT-6.2 Sol). Keep the two in step when either changes.
  codexReasoningEffort: "high",
  codexWebSearch: "live",
  codexAppToolApprovalMode: "inherit",
  codexShowRawReasoning: false,
  codexReasoningSummary: "auto",
  codexReasoningSummarySupport: "auto",
  codexFastMode: false,
  cursorBinaryPath: "",
  cursorMode: "agent",
  cursorApprovalMode: "auto",
  cursorEffort: "medium",
  cursorFastMode: false,
  kiroBinaryPath: "",
  kiroEffort: "medium",
  kiroApprovalMode: "auto",
  opencodeBinaryPath: "",
  opencodeEffort: "medium",
  opencodeApprovalMode: "auto",
  promptResponseStyle: DEFAULT_PROMPT_RESPONSE_STYLE,
  promptPrDescription: DEFAULT_PROMPT_PR_DESCRIPTION,
  promptInlineCompletion: DEFAULT_PROMPT_INLINE_COMPLETION,
  workspaceTurnSummaryPrompt: DEFAULT_PROMPT_WORKSPACE_TURN_SUMMARY,
  auxiliaryInferencePolicy: DEFAULT_AUXILIARY_INFERENCE_POLICY,
  auxiliaryInferenceDefault: DEFAULT_AUX_INFERENCE_DEFAULT,
  ...DEFAULT_WORKSPACE_KICKOFF_SETTINGS,

  // Lens
  lensSourceMappingHeuristic: true,
  lensSourceMappingReactDebugSource: false,
  lensSessionScope: "project",
  lensAgentPresentationMode: "split-right",
  lensSiteToolsEnabled: false,
  lensAllowedHosts: [],
  lensBlockedHosts: [],
  lensDeveloperModeCdp: true,
  lensCdpLocalHostExemption: true,
  lensCdpApprovedHosts: [],
};

export function normalizeLensSessionScope(value: unknown): LensSessionScope {
  return value === "workspace" ? "workspace" : "project";
}

export function normalizeLensAgentPresentationMode(
  value: unknown,
): LensAgentPresentationMode {
  return value === "background-tab" || value === "agent-decides"
    ? value
    : "split-right";
}

export function normalizePersistedLensSettings(
  value: Record<string, unknown>,
): Pick<
  AppSettings,
  | "lensAllowedHosts"
  | "lensBlockedHosts"
  | "lensCdpApprovedHosts"
  | "lensCdpLocalHostExemption"
  | "lensSessionScope"
  | "lensAgentPresentationMode"
  | "lensSiteToolsEnabled"
  | "lensDeveloperModeCdp"
> {
  return {
    lensAllowedHosts: normalizeLensHostList(
      value.lensAllowedHosts,
      defaultSettings.lensAllowedHosts,
    ),
    lensBlockedHosts: normalizeLensHostList(
      value.lensBlockedHosts,
      defaultSettings.lensBlockedHosts,
    ),
    lensCdpApprovedHosts: normalizeLensHostList(
      value.lensCdpApprovedHosts,
      defaultSettings.lensCdpApprovedHosts,
    ),
    lensCdpLocalHostExemption:
      typeof value.lensCdpLocalHostExemption === "boolean"
        ? value.lensCdpLocalHostExemption
        : defaultSettings.lensCdpLocalHostExemption,
    lensSiteToolsEnabled: value.lensSiteToolsEnabled === true,
    lensSessionScope: normalizeLensSessionScope(value.lensSessionScope),
    lensAgentPresentationMode: normalizeLensAgentPresentationMode(
      value.lensAgentPresentationMode,
    ),
    lensDeveloperModeCdp:
      typeof value.lensDeveloperModeCdp === "boolean"
        ? value.lensDeveloperModeCdp
        : defaultSettings.lensDeveloperModeCdp,
  };
}

export function createDefaultProviderAvailability() {
  return Object.fromEntries(
    listProviderIds().map((providerId) => [providerId, false] as const),
  ) as Record<ProviderId, boolean>;
}
