import { i18n } from "@/i18n/runtime";
import { canonicalApiConnectionModelId } from "./api-connections";
import {
  CLAUDE_FABLE_MODEL,
  clampCodexEffortToModel,
  DEFAULT_CLAUDE_HAIKU_MODEL,
  DEFAULT_CLAUDE_OPUS_1M_MODEL,
  DEFAULT_CLAUDE_OPUS_MODEL,
  DEFAULT_CLAUDE_SONNET_1M_MODEL,
  DEFAULT_CLAUDE_SONNET_MODEL,
  getDefaultModelForProvider,
  getModelCapability,
  getProviderLabel,
  getSdkModelOptions,
  isAutoModelId,
  LEGACY_CLAUDE_FABLE_MODEL,
  LEGACY_CLAUDE_HAIKU_MODEL,
  listProviderIds,
  resolveDefaultClaudeEffortForModel,
  resolveDefaultCodexEffortForModel,
  toHumanModelName,
  type ModelTier,
  upgradePinnedCodexModel,
  upgradePinnedFableModel,
  upgradePinnedHaikuModel,
} from "@/lib/providers/model-catalog";
import type { ProviderId } from "@/lib/providers/provider.types";

/* -------------------------------------------------------------------------- */
/* Schema                                                                     */
/* -------------------------------------------------------------------------- */

export const AUTO_ROUTING_PROFILE_VERSION = 6 as const;

export const TASK_CLASSES = [
  "plan",
  "implement",
  "quick-edit",
  "debug",
  "review",
  "ci-fix",
  "docs",
  "research",
  "safety-critical",
] as const;
export type TaskClass = (typeof TASK_CLASSES)[number];

export const ROUTER_ROLES = ["primary", "advisor", "worker", "delegate"] as const;
export type RouterRole = (typeof ROUTER_ROLES)[number];

/** Roles a rule can be written for: the task's own turns and delegated tasks. */
export const SELECTABLE_ROUTER_ROLES = ["primary", "delegate"] as const satisfies readonly RouterRole[];
/**
 * Roles nothing routes any more: second opinions and in-turn workers are
 * subagents now. Still parsed, so a stored rule stays readable instead of
 * vanishing, but never offered for a new rule, a starter, or Reset.
 */
export const LEGACY_ROUTER_ROLES = ["advisor", "worker"] as const satisfies readonly RouterRole[];

export function isLegacyRouterRole(role: RouterRole): boolean {
  return (LEGACY_ROUTER_ROLES as readonly RouterRole[]).includes(role);
}

export const STANCES = ["cost-saver", "balanced", "quality-first"] as const;
export type Stance = (typeof STANCES)[number];

/**
 * One ordinal difficulty scale, lowest first: the classifier's complexity
 * answer and the condition a rule can name. See `ROUTE_LEVELS`.
 */
export const ROUTE_COMPLEXITIES = ["low", "medium", "high", "expert", "extreme"] as const;
export type RouteComplexity = (typeof ROUTE_COMPLEXITIES)[number];

/**
 * Strength rungs the router reasons in. Distinct from `ModelTier` on purpose:
 * the catalog groups Fable and Opus under one `frontier` tier, while routing
 * needs to tell "the most capable model" apart from "the everyday flagship".
 * Ordered strongest first so a stance step of +1 means "one rung stronger".
 */
export const ROUTE_TIERS = ["frontier", "flagship", "balanced", "light"] as const;
export type RouteTier = (typeof ROUTE_TIERS)[number];

/**
 * Provider selectors a rule may name. Concrete ids pin a provider;
 * `any-eligible` follows the provider already running the task (or the
 * primary, for delegated roles); `alternate-provider` picks the *other*
 * provider, which is how cross-model review and second-opinion advice are
 * expressed without hard-coding a provider.
 */
export type RouteProviderSelector =
  | ProviderId
  | "any-eligible"
  | "alternate-provider";

/**
 * Where the work lives: the interface people see (`ui`) or the behavior
 * behind it (`logic`). From the classifier, or a UI keyword match when it
 * does not answer; absent when unclear.
 */
export const ROUTE_DOMAINS = ["ui", "logic"] as const;
export type RouteDomain = (typeof ROUTE_DOMAINS)[number];

export interface RouteRuleWhen {
  taskClass?: TaskClass;
  /** Matches only when the work's domain is known and equal. */
  domain?: RouteDomain;
  /** Absent means the rule applies to the primary turn only. */
  role?: RouterRole;
  /** Slash command / skill names (without the leading slash). */
  skill?: string[];
  complexity?: RouteComplexity;
  sensitive?: boolean;
  /** Fires only when the tightest usage window is at least this percent used. */
  budgetUsedAtLeast?: number;
}

/**
 * A rule tier that follows the level ladder (Simple on the light rung,
 * Standard and Complex on the flagship, Expert and Extreme on the frontier)
 * instead of naming one rung, so a rule can pick the provider while the
 * level keeps picking the model.
 */
export const FOLLOW_LEVEL_TIER = "follow-level" as const;
export type RouteRuleTier = RouteTier | typeof FOLLOW_LEVEL_TIER;

/**
 * Rules the Provider strengths table writes (`strength-<task class>`). They
 * rank below an agent's preferred provider; see `provider-strength-presets.ts`.
 */
export const STRENGTH_RULE_ID_PREFIX = "strength-";

export function isStrengthRule(rule: Pick<RouteRule, "id">) {
  return rule.id.startsWith(STRENGTH_RULE_ID_PREFIX);
}

export interface RouteRuleThen {
  providerId: RouteProviderSelector;
  /** Exact model id; when set it wins over `tier`. */
  model?: string;
  /**
   * One rung, or `follow-level` for the level's rung. Absent (and no
   * `model`), the provider's fallback model decides the rung.
   */
  tier?: RouteRuleTier;
  /** Effort name on the provider's own scale; absent follows the model default. */
  effort?: string;
}

export interface RouteRule {
  id: string;
  when: RouteRuleWhen;
  then: RouteRuleThen;
  /** Short human sentence shown wherever the decision is surfaced. */
  reason: string;
  enabled: boolean;
}

export interface RouteFallback {
  model: string;
  effort?: string;
}

export interface BudgetGuard {
  /** Percent of the tightest usage window at which routes step one rung down. */
  stepDownAt: number;
  /** Percent at which every route collapses to the cheapest eligible model. */
  cheapestAt: number;
}

export interface RouterSignalToggles {
  classifier: boolean;
  skillRouting: boolean;
  budgetGuard: boolean;
  safetyEscalation: boolean;
  providerSwitch: boolean;
}

/**
 * A user's setting for one level: the rung its model comes from and its
 * effort range. Absent fields of a level keep `ROUTE_LEVELS`.
 */
export interface RouteLevelSetting {
  tier: RouteTier;
  /** Balanced-stance effort, inside `effortRange`. */
  effort: RouteLevelEffort;
  /** [cost-saver end, quality-first end], lowest first. */
  effortRange: readonly [RouteLevelEffort, RouteLevelEffort];
}

export interface AutoRoutingProfile {
  version: typeof AUTO_ROUTING_PROFILE_VERSION;
  id: string;
  name: string;
  stance: Stance;
  rules: RouteRule[];
  fallbacks: Record<ProviderId, RouteFallback>;
  /** Empty (or absent) means every catalog model of that provider is eligible. */
  eligibleModelsByProvider: Partial<Record<ProviderId, string[]>>;
  budgetGuard: BudgetGuard;
  signals: RouterSignalToggles;
  /** Customized levels; a level that is absent runs on `ROUTE_LEVELS`. */
  levels: Partial<Record<RouteComplexity, RouteLevelSetting>>;
}

/* -------------------------------------------------------------------------- */
/* Ladders                                                                    */
/* -------------------------------------------------------------------------- */

const ROUTE_TIER_BY_MODEL: Readonly<Record<string, RouteTier>> = {
  [CLAUDE_FABLE_MODEL]: "frontier",
  [LEGACY_CLAUDE_FABLE_MODEL]: "frontier",
  "claude-fable-5": "frontier",
  [DEFAULT_CLAUDE_OPUS_MODEL]: "flagship",
  [DEFAULT_CLAUDE_OPUS_1M_MODEL]: "flagship",
  opusplan: "flagship",
  [DEFAULT_CLAUDE_SONNET_MODEL]: "balanced",
  [DEFAULT_CLAUDE_SONNET_1M_MODEL]: "balanced",
  "claude-sonnet-5": "balanced",
  "claude-sonnet-5[1m]": "balanced",
  [DEFAULT_CLAUDE_HAIKU_MODEL]: "light",
  [LEGACY_CLAUDE_HAIKU_MODEL]: "light",
  "gpt-6.3-astra": "frontier",
  "gpt-6.2-astra": "frontier",
  "gpt-6-astra": "frontier",
  "gpt-6.2-sol": "flagship",
  "gpt-6.1-sol": "flagship",
  "gpt-6-sol": "flagship",
  "gpt-6-luna": "light",
  "gpt-5.6-sol": "flagship",
  "gpt-5.5": "flagship",
  "gpt-6.1-terra": "balanced",
  "gpt-5.6-terra": "balanced",
  "gpt-5.6-luna": "light",
};

const MODEL_TIER_TO_ROUTE_TIER: Readonly<Record<ModelTier, RouteTier>> = {
  frontier: "flagship",
  heavy: "balanced",
  standard: "balanced",
  light: "light",
};

/**
 * Default effort per rung when a rule names a tier without an effort. Every
 * rung starts at medium: the level a task is classified at, not the rung,
 * decides when deeper effort is worth paying for (see `ROUTE_LEVELS`).
 */
const DEFAULT_EFFORT_BY_ROUTE_TIER: Readonly<Record<RouteTier, string>> = {
  frontier: "medium",
  flagship: "medium",
  balanced: "medium",
  light: "medium",
};

/**
 * Catalog models Auto does not pick unless the user allows them explicitly.
 * Haiku 4.5 rejects an effort value. Haiku 5.5 is not listed: it is the light
 * Claude route, matching GPT-6 Luna on the Codex side.
 */
export const AUTO_ROUTING_OPT_IN_MODELS: ReadonlySet<string> = new Set([
  LEGACY_CLAUDE_HAIKU_MODEL,
]);

/**
 * Models whose per-message effort changes keep the prompt cache warm, so the
 * budget guard lowers their effort instead of swapping the model (a model
 * switch always invalidates the cache and reprices that turn's input ~10×).
 */
const CACHE_PRESERVING_EFFORT_MODELS: ReadonlySet<string> = new Set([
  CLAUDE_FABLE_MODEL,
  DEFAULT_CLAUDE_OPUS_MODEL,
  DEFAULT_CLAUDE_OPUS_1M_MODEL,
]);

/**
 * How long after a turn finishes its model's prompt cache is treated as warm.
 * Each model has its own cache, so a model change inside that window re-reads
 * the whole conversation at the cache-write rate (1.25-2x input price) instead
 * of the cache-read rate (0.05-0.1x); Auto holds a step-down or same-rung
 * switch until then. A step-up to a stronger rung never waits.
 *
 * - Claude: 60 minutes. Claude Code's main conversation on a subscription
 *   writes its cache with the one-hour TTL.
 * - Codex: 30 minutes. OpenAI keeps cached prefixes from minutes up to about
 *   an hour of inactivity; half an hour sits inside that range.
 * - Any other provider: 5 minutes, the default ephemeral cache TTL.
 */
export const CLAUDE_PROMPT_CACHE_WARM_MS = 60 * 60_000;
export const CODEX_PROMPT_CACHE_WARM_MS = 30 * 60_000;
export const DEFAULT_PROMPT_CACHE_WARM_MS = 5 * 60_000;

export function promptCacheWarmWindowMs(providerId: ProviderId): number {
  return providerId === "claude-code"
    ? CLAUDE_PROMPT_CACHE_WARM_MS
    : providerId === "codex"
      ? CODEX_PROMPT_CACHE_WARM_MS
      : DEFAULT_PROMPT_CACHE_WARM_MS;
}

/**
 * True while the previous turn's prompt cache is still warm: the turn has a
 * known finish time inside the provider's window and no compaction followed
 * it. A compaction replaces the conversation with a summary, so a model change
 * after it re-reads little.
 */
export function isPromptCacheWarm(args: {
  providerId: ProviderId;
  lastCompletedAt: number | null | undefined;
  compactedSince?: boolean;
  now: number;
}): boolean {
  if (args.compactedSince || typeof args.lastCompletedAt !== "number" || !Number.isFinite(args.lastCompletedAt)) {
    return false;
  }
  return args.now - args.lastCompletedAt <= promptCacheWarmWindowMs(args.providerId);
}

const CLAUDE_EFFORT_SCALE = ["low", "medium", "high", "xhigh", "max"] as const;
/**
 * Efforts a level may name. One scale for both providers, so it stops at the
 * top Claude effort; a rule can still ask Codex for `ultra`.
 */
export const ROUTE_LEVEL_EFFORTS = CLAUDE_EFFORT_SCALE;
export type RouteLevelEffort = (typeof ROUTE_LEVEL_EFFORTS)[number];
const CODEX_EFFORT_SCALE = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
] as const;

/** Models that reject an explicit effort value outright. */
const MODELS_WITHOUT_EFFORT: ReadonlySet<string> = new Set([
  LEGACY_CLAUDE_HAIKU_MODEL,
]);

export function resolveRouteTierForModel(model: string): RouteTier {
  const trimmed = model.trim();
  // Gateway ids carry a vendor prefix (`openai/gpt-6.3-astra`); the explicit
  // rung belongs to the model, not to how a connection names it.
  const known = ROUTE_TIER_BY_MODEL[trimmed] ?? ROUTE_TIER_BY_MODEL[canonicalApiConnectionModelId(trimmed)];
  if (known) {
    return known;
  }
  if (isAutoModelId({ model: trimmed })) {
    return "light";
  }
  const capability = getModelCapability({ model: trimmed });
  return capability ? MODEL_TIER_TO_ROUTE_TIER[capability.tier] : "balanced";
}

function routeTierIndex(tier: RouteTier) {
  return ROUTE_TIERS.indexOf(tier);
}

function clampIndex(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/* -------------------------------------------------------------------------- */
/* Stance                                                                     */
/* -------------------------------------------------------------------------- */

export const STANCE_LABELS: Readonly<Record<Stance, string>> = {
  get "cost-saver"() { return i18n.t("providers:autoRoutingProfile.costSaver"); },
  get balanced() { return i18n.t("providers:autoRoutingProfile.balanced"); },
  get "quality-first"() { return i18n.t("providers:autoRoutingProfile.qualityFirst"); },
};

export const STANCE_DESCRIPTIONS: Readonly<Record<Stance, string>> = {
  get "cost-saver"() { return i18n.t("providers:autoRoutingProfile.sameModelsEachLevelRunsAt"); },
  get balanced() { return i18n.t("providers:autoRoutingProfile.sameModelsEachLevelRunsAtVariant2ab0fa3e"); },
  get "quality-first"() { return i18n.t("providers:autoRoutingProfile.sameModelsEachLevelRunsAtVariantc38c22b1"); },
};

/** Effort step the stance applies inside the level's effort range. */
const STANCE_SHIFT: Readonly<Record<Stance, -1 | 0 | 1>> = {
  "cost-saver": -1,
  balanced: 0,
  "quality-first": 1,
};

export const STANCE_BUDGET_GUARD: Readonly<Record<Stance, BudgetGuard>> = {
  "cost-saver": { stepDownAt: 60, cheapestAt: 90 },
  balanced: { stepDownAt: 80, cheapestAt: 97 },
  "quality-first": { stepDownAt: 90, cheapestAt: 99 },
};

export function stanceFromObjective(objective: number | undefined): Stance {
  if (typeof objective !== "number" || !Number.isFinite(objective)) {
    return "balanced";
  }
  if (objective <= 0.2) {
    return "cost-saver";
  }
  if (objective >= 0.8) {
    return "quality-first";
  }
  return "balanced";
}

export interface AppliedStance {
  stance: Stance;
  /**
   * Effort step every route moves by: −1, 0 or +1, clamped to the effort
   * range of the task's effective level, including the Quality-first floor
   * for primary implementation and review.
   */
  shift: -1 | 0 | 1;
  budgetGuard: BudgetGuard;
}

/** What the profile's stance does to every route, before any rule runs. */
export function applyStance(profile: AutoRoutingProfile): AppliedStance {
  return {
    stance: profile.stance,
    shift: STANCE_SHIFT[profile.stance],
    budgetGuard: profile.budgetGuard,
  };
}

/** Change preference while preserving manually customized budget thresholds. */
export function withStance(
  profile: AutoRoutingProfile,
  stance: Stance,
): AutoRoutingProfile {
  return {
    ...profile,
    ...(isStarterProfileId(profile.id)
      ? { id: `starter-${stance}`, name: STANCE_LABELS[stance] }
      : {}),
    stance,
    budgetGuard: profile.budgetGuard.stepDownAt === STANCE_BUDGET_GUARD[profile.stance].stepDownAt
      && profile.budgetGuard.cheapestAt === STANCE_BUDGET_GUARD[profile.stance].cheapestAt
      ? { ...STANCE_BUDGET_GUARD[stance] }
      : { ...profile.budgetGuard },
  };
}

/* -------------------------------------------------------------------------- */
/* Starter profiles                                                           */
/* -------------------------------------------------------------------------- */

export const TASK_CLASS_LABELS: Readonly<Record<TaskClass, string>> = {
  get plan() { return i18n.t("settingsProviders:cursorSection.modes.plan.label"); },
  get implement() { return i18n.t("providers:autoRoutingProfile.implement"); },
  get "quick-edit"() { return i18n.t("providers:autoRoutingProfile.quickEdit"); },
  get debug() { return i18n.t("providers:autoRoutingProfile.debug"); },
  get review() { return i18n.t("settingsConnections:settingsDialogAutoRoutingWizard.review"); },
  get "ci-fix"() { return i18n.t("providers:autoRoutingProfile.ciFix"); },
  get docs() { return i18n.t("providers:autoRoutingProfile.docs"); },
  get research() { return i18n.t("providers:autoRoutingProfile.research"); },
  get "safety-critical"() { return i18n.t("providers:autoRoutingProfile.safetyCritical"); },
};

export const ROUTER_ROLE_LABELS: Readonly<Record<RouterRole, string>> = {
  get primary() { return i18n.t("providers:autoRoutingProfile.rolePrimary"); },
  get advisor() { return i18n.t("providers:autoRoutingProfile.advisor"); },
  get worker() { return i18n.t("providers:autoRoutingProfile.worker"); },
  get delegate() { return i18n.t("providers:autoRoutingProfile.delegate"); },
};

export const ROUTE_DOMAIN_LABELS: Readonly<Record<RouteDomain, string>> = {
  get ui() { return i18n.t("providers:autoRoutingProfile.domainUi"); },
  get logic() { return i18n.t("providers:autoRoutingProfile.domainLogic"); },
};

export const ROUTE_TIER_LABELS: Readonly<Record<RouteTier, string>> = {
  get frontier() { return i18n.t("providers:autoRoutingProfile.frontier"); },
  get flagship() { return i18n.t("providers:autoRoutingProfile.flagship"); },
  get balanced() { return i18n.t("providers:autoRoutingProfile.balanced"); },
  get light() { return i18n.t("providers:autoRoutingProfile.tierLight"); },
};

function rule(
  id: string,
  when: RouteRuleWhen,
  then: RouteRuleThen,
  reason: string,
): RouteRule {
  return { id, when, then, reason, enabled: true };
}

export const ROUTE_COMPLEXITY_LABELS: Readonly<Record<RouteComplexity, string>> = {
  get low() { return i18n.t("providers:autoRoutingProfile.simple"); },
  get medium() { return i18n.t("providers:autoRoutingProfile.standard"); },
  get high() { return i18n.t("providers:autoRoutingProfile.complex"); },
  get expert() { return i18n.t("providers:autoRoutingProfile.expert"); },
  get extreme() { return i18n.t("providers:autoRoutingProfile.extreme"); },
};

export interface RouteLevel {
  complexity: RouteComplexity;
  /** Plain-language description of the work this level covers. */
  description: string;
  /** Rung the level's model comes from. */
  tier: RouteTier;
  /** Weakest rung the level may land on, under budget pressure included. */
  floor: RouteTier;
  /** Balanced-stance effort. */
  effort: RouteLevelEffort;
  /** Effort range a stance may move within: [cost-saver end, quality-first end]. */
  effortRange: readonly [RouteLevelEffort, RouteLevelEffort];
}

/**
 * The routing ladder, lowest level first. Each level is one model rung and an
 * effort range; the preference picks a point inside the range.
 *
 *   Simple    light (Haiku 5.5 / GPT-6 Luna)             low – medium
 *   Standard  flagship (Opus 5.5 / GPT-6.2 Sol)          medium – high
 *   Complex   flagship                                   high – xhigh
 *   Expert    frontier (Fable 5.2 / GPT-6.3 Astra)       low – medium
 *   Extreme   frontier                                   medium – high
 *
 * Most work is Standard. The frontier rungs need explicit evidence from the
 * classifier; local rules never infer them. The frontier models stop at high
 * effort by default: their xhigh costs far more than it adds for most work, so
 * reaching it is a level setting the user chooses (`profile.levels`).
 */
export const ROUTE_LEVELS: readonly RouteLevel[] = [
  {
    complexity: "low",
    get description() { return i18n.t("providers:autoRoutingProfile.aBoundedObviousStepATypo"); },
    tier: "light",
    floor: "light",
    effort: "medium",
    effortRange: ["low", "medium"],
  },
  {
    complexity: "medium",
    get description() { return i18n.t("providers:autoRoutingProfile.ordinaryConnectedWorkInKnownCode"); },
    tier: "flagship",
    floor: "balanced",
    effort: "medium",
    effortRange: ["medium", "high"],
  },
  {
    complexity: "high",
    get description() { return i18n.t("providers:autoRoutingProfile.difficultCoupledWorkCrossModuleChanges"); },
    tier: "flagship",
    floor: "flagship",
    effort: "high",
    effortRange: ["high", "xhigh"],
  },
  {
    complexity: "expert",
    get description() { return i18n.t("providers:autoRoutingProfile.judgmentBeyondStrongImplementationArchitectureDesign"); },
    tier: "frontier",
    floor: "flagship",
    effort: "medium",
    effortRange: ["low", "medium"],
  },
  {
    complexity: "extreme",
    get description() { return i18n.t("providers:autoRoutingProfile.exceptionalResearchGradeReasoningRareBy"); },
    tier: "frontier",
    floor: "frontier",
    effort: "high",
    effortRange: ["medium", "high"],
  },
];

/** The built-in level, ignoring any user setting. */
export function getRouteLevel(complexity: RouteComplexity): RouteLevel {
  return ROUTE_LEVELS.find((level) => level.complexity === complexity) ?? ROUTE_LEVELS[1]!;
}

function levelEffortIndex(effort: string) {
  return (ROUTE_LEVEL_EFFORTS as readonly string[]).indexOf(effort);
}

/**
 * The level as this profile runs it: the user's setting over the built-in
 * one. The floor never sits above the chosen rung, so lowering a level's rung
 * also lowers how far the budget guard may step it down to.
 */
export function getProfileRouteLevel(
  profile: Pick<AutoRoutingProfile, "levels">,
  complexity: RouteComplexity,
): RouteLevel {
  const base = getRouteLevel(complexity);
  const setting = profile.levels?.[complexity];
  if (!setting) {
    return base;
  }
  return {
    complexity: base.complexity,
    get description() { return base.description; },
    tier: setting.tier,
    floor: ROUTE_TIERS[Math.max(routeTierIndex(base.floor), routeTierIndex(setting.tier))] ?? base.floor,
    effort: setting.effort,
    effortRange: setting.effortRange,
  };
}

/** Every level as this profile runs it, lowest first. */
export function listProfileRouteLevels(profile: Pick<AutoRoutingProfile, "levels">): RouteLevel[] {
  return ROUTE_COMPLEXITIES.map((complexity) => getProfileRouteLevel(profile, complexity));
}

/** True when the profile carries its own setting for the level. */
export function isRouteLevelCustomized(
  profile: Pick<AutoRoutingProfile, "levels">,
  complexity: RouteComplexity,
): boolean {
  return Boolean(profile.levels?.[complexity]);
}

/**
 * Coerces a stored or edited level setting: a known rung, a range ordered
 * lowest first, and an effort inside that range. `null` when the value is not
 * a level setting, or it equals the built-in level (nothing to store).
 */
export function normalizeRouteLevelSetting(
  complexity: RouteComplexity,
  value: unknown,
): RouteLevelSetting | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const base = getRouteLevel(complexity);
  const candidate = value as { tier?: unknown; effort?: unknown; effortRange?: unknown };
  const tier = ROUTE_TIERS.includes(candidate.tier as RouteTier) ? (candidate.tier as RouteTier) : base.tier;
  const rawRange = Array.isArray(candidate.effortRange) ? candidate.effortRange : [];
  const bound = (entry: unknown, fallback: RouteLevelEffort) =>
    levelEffortIndex(entry as string) >= 0 ? (entry as RouteLevelEffort) : fallback;
  const first = bound(rawRange[0], base.effortRange[0]);
  const second = bound(rawRange[1], base.effortRange[1]);
  const [low, high] = levelEffortIndex(first) <= levelEffortIndex(second) ? [first, second] : [second, first];
  const requested = bound(candidate.effort, base.effort);
  const effort = ROUTE_LEVEL_EFFORTS[
    clampIndex(levelEffortIndex(requested), levelEffortIndex(low), levelEffortIndex(high))
  ] ?? low;
  if (
    tier === base.tier
    && effort === base.effort
    && low === base.effortRange[0]
    && high === base.effortRange[1]
  ) {
    return null;
  }
  return { tier, effort, effortRange: [low, high] };
}

/**
 * The profile with one level set, or reset to the built-in level when the
 * setting is `null` or matches it.
 */
export function withRouteLevel(
  profile: AutoRoutingProfile,
  complexity: RouteComplexity,
  setting: RouteLevelSetting | null,
): AutoRoutingProfile {
  const { [complexity]: _previous, ...rest } = profile.levels ?? {};
  const normalized = setting ? normalizeRouteLevelSetting(complexity, setting) : null;
  return { ...profile, levels: normalized ? { ...rest, [complexity]: normalized } : rest };
}

function complexityIndex(complexity: RouteComplexity) {
  return ROUTE_COMPLEXITIES.indexOf(complexity);
}

/** The stronger of two levels. */
export function maxComplexity(left: RouteComplexity, right: RouteComplexity): RouteComplexity {
  return complexityIndex(left) >= complexityIndex(right) ? left : right;
}

const LEVEL_RULE_REASONS: Readonly<Record<RouteComplexity, string>> = {
  get low() { return i18n.t("providers:autoRoutingProfile.levelRuleSimple"); },
  get medium() { return i18n.t("providers:autoRoutingProfile.levelRuleStandard"); },
  get high() { return i18n.t("providers:autoRoutingProfile.levelRuleComplex"); },
  get expert() { return i18n.t("providers:autoRoutingProfile.levelRuleExpert"); },
  get extreme() { return i18n.t("providers:autoRoutingProfile.levelRuleExtreme"); },
};

/** Rule id of each level's starter rule. */
export const LEVEL_RULE_IDS: Readonly<Record<RouteComplexity, string>> = {
  low: "bounded",
  medium: "standard",
  high: "complex",
  expert: "expert",
  extreme: "extreme",
};

/**
 * One shared role table; the three starters differ only by stance. The two
 * frontier levels come first so a sensitive expert task keeps its rung; a
 * sensitive task otherwise runs at least as Complex work. A level rule names
 * no rung or effort of its own: it follows the level, so editing a level in
 * Settings changes what its rule runs.
 */
export function buildStarterRules(): RouteRule[] {
  const levelRule = (complexity: RouteComplexity) =>
    rule(LEVEL_RULE_IDS[complexity],
      { complexity },
      { providerId: "any-eligible", tier: FOLLOW_LEVEL_TIER },
      LEVEL_RULE_REASONS[complexity]);
  return [
    rule("delegate-default", { role: "delegate" },
      { providerId: "any-eligible", tier: "flagship", effort: "medium" },
      i18n.t("providers:autoRoutingProfile.delegatedTasksStartOnTheFlagship")),
    levelRule("extreme"),
    levelRule("expert"),
    rule("safety-critical", { taskClass: "safety-critical" },
      { providerId: "any-eligible", tier: "flagship", effort: "high" },
      i18n.t("providers:autoRoutingProfile.sensitiveChangesRunOnTheFlagship")),
    levelRule("high"),
    levelRule("medium"),
    levelRule("low"),
  ];
}

function buildDefaultFallbacks(): Record<ProviderId, RouteFallback> {
  const fallbacks = {} as Record<ProviderId, RouteFallback>;
  for (const providerId of listProviderIds()) {
    fallbacks[providerId] = {
      model: getDefaultModelForProvider({ providerId }),
    };
  }
  return fallbacks;
}

export function buildDefaultSignalToggles(): RouterSignalToggles {
  return {
    classifier: true,
    skillRouting: true,
    budgetGuard: true,
    safetyEscalation: true,
    providerSwitch: false,
  };
}

export const STARTER_PROFILE_IDS = [
  "starter-balanced",
  "starter-cost-saver",
  "starter-quality-first",
] as const;
export type StarterProfileId = (typeof STARTER_PROFILE_IDS)[number];

const STARTER_STANCE_BY_ID: Readonly<Record<StarterProfileId, Stance>> = {
  "starter-balanced": "balanced",
  "starter-cost-saver": "cost-saver",
  "starter-quality-first": "quality-first",
};

export function buildStarterProfile(id: StarterProfileId): AutoRoutingProfile {
  // Persisted ids from older builds may not match; balanced is the safe rung.
  const stance: Stance = STARTER_STANCE_BY_ID[id] ?? "balanced";
  return {
    version: AUTO_ROUTING_PROFILE_VERSION,
    id,
    name: STANCE_LABELS[stance],
    stance,
    rules: buildStarterRules(),
    fallbacks: buildDefaultFallbacks(),
    eligibleModelsByProvider: {},
    budgetGuard: { ...STANCE_BUDGET_GUARD[stance] },
    signals: buildDefaultSignalToggles(),
    levels: {},
  };
}

export const STARTER_PROFILES: readonly AutoRoutingProfile[] =
  STARTER_PROFILE_IDS.map(buildStarterProfile);

export interface RoleTableGroup {
  role: RouterRole;
  /** A role nothing routes any more; its stored rules are shown read-only. */
  legacy: boolean;
  /** Each rule with its index in `profile.rules`, in table order. */
  rules: Array<{ rule: RouteRule; index: number }>;
}

/**
 * The Role table's groups: the selectable roles always, then a legacy role
 * only when stored rules still name it.
 */
export function buildRoleTableGroups(rules: readonly RouteRule[]): RoleTableGroup[] {
  const byRole = new Map<RouterRole, RoleTableGroup["rules"]>(ROUTER_ROLES.map((role) => [role, []]));
  rules.forEach((rule, index) => byRole.get(rule.when.role ?? "primary")?.push({ rule, index }));
  return [...SELECTABLE_ROUTER_ROLES, ...LEGACY_ROUTER_ROLES]
    .map((role) => ({ role, legacy: isLegacyRouterRole(role), rules: byRole.get(role) ?? [] }))
    .filter((group) => !group.legacy || group.rules.length > 0);
}

export const DEFAULT_AUTO_ROUTING_PROFILE_ID: StarterProfileId =
  "starter-balanced";

export function isStarterProfileId(value: string): value is StarterProfileId {
  return (STARTER_PROFILE_IDS as readonly string[]).includes(value);
}

export const CUSTOM_PROFILE_ID = "custom";

/** A user-owned copy the editor can mutate without touching the starters. */
export function cloneProfileAsCustom(
  profile: AutoRoutingProfile,
): AutoRoutingProfile {
  return {
    ...structuredCloneProfile(profile),
    id: CUSTOM_PROFILE_ID,
    name: i18n.t("common:labels.custom"),
  };
}

function structuredCloneProfile(profile: AutoRoutingProfile): AutoRoutingProfile {
  return {
    ...profile,
    rules: profile.rules.map((entry) => ({
      ...entry,
      when: { ...entry.when, ...(entry.when.skill ? { skill: [...entry.when.skill] } : {}) },
      then: { ...entry.then },
    })),
    fallbacks: Object.fromEntries(
      Object.entries(profile.fallbacks).map(([key, value]) => [key, { ...value }]),
    ) as Record<ProviderId, RouteFallback>,
    eligibleModelsByProvider: Object.fromEntries(
      Object.entries(profile.eligibleModelsByProvider).map(([key, value]) => [
        key,
        [...(value ?? [])],
      ]),
    ),
    budgetGuard: { ...profile.budgetGuard },
    signals: { ...profile.signals },
    levels: Object.fromEntries(
      Object.entries(profile.levels ?? {}).map(([key, value]) => [
        key,
        { ...value, effortRange: [...value.effortRange] as RouteLevelSetting["effortRange"] },
      ]),
    ),
  };
}

/* -------------------------------------------------------------------------- */
/* Validation and migration                                                   */
/* -------------------------------------------------------------------------- */

const PROVIDER_ID_SET: ReadonlySet<string> = new Set(listProviderIds());

function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && PROVIDER_ID_SET.has(value);
}

function isProviderSelector(value: unknown): value is RouteProviderSelector {
  return (
    isProviderId(value) ||
    value === "any-eligible" ||
    value === "alternate-provider"
  );
}

function isRouteRuleTier(value: unknown): value is RouteRuleTier {
  return value === FOLLOW_LEVEL_TIER || ROUTE_TIERS.includes(value as RouteTier);
}

function normalizePercent(value: unknown, fallback: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(100, Math.max(0, Math.round(value)));
}

function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter((entry, index, entries) => entry.length > 0 && entries.indexOf(entry) === index);
}

/**
 * A pinned Haiku 4.5, Fable 5.1, GPT-5.6 Terra, GPT-6.1 Sol, GPT-6.2 Astra or
 * GPT-6 Astra id moved onto its successor on the same rung.
 */
function upgradePinnedRouteModel(model: string) {
  return upgradePinnedCodexModel(
    upgradePinnedFableModel(upgradePinnedHaikuModel(model)),
  );
}

/**
 * A stored allow-list can predate Haiku 5.5, Fable 5.2, GPT-6.1 Terra, GPT-6.2
 * Sol or GPT-6.3 Astra; a pinned previous model moves onto its successor on
 * the same rung (see `upgradePinnedRouteModel`).
 */
function normalizeEligibleModelList(value: unknown): string[] {
  return normalizeStringList(
    normalizeStringList(value).map(upgradePinnedRouteModel),
  );
}

function normalizeRule(value: unknown, index: number): RouteRule | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const candidate = value as Partial<RouteRule>;
  const when = (candidate.when ?? {}) as Partial<RouteRuleWhen>;
  const then = (candidate.then ?? {}) as Partial<RouteRuleThen>;
  if (!isProviderSelector(then.providerId)) {
    return null;
  }
  const skill = normalizeStringList(when.skill).map((entry) =>
    entry.replace(/^\//, "").toLowerCase(),
  );
  const normalizedWhen: RouteRuleWhen = {
    ...(TASK_CLASSES.includes(when.taskClass as TaskClass)
      ? { taskClass: when.taskClass as TaskClass }
      : {}),
    ...(ROUTE_DOMAINS.includes(when.domain as RouteDomain)
      ? { domain: when.domain as RouteDomain }
      : {}),
    ...(ROUTER_ROLES.includes(when.role as RouterRole)
      ? { role: when.role as RouterRole }
      : {}),
    ...(skill.length > 0 ? { skill } : {}),
    ...(ROUTE_COMPLEXITIES.includes(when.complexity as RouteComplexity)
      ? { complexity: when.complexity as RouteComplexity }
      : {}),
    ...(typeof when.sensitive === "boolean" ? { sensitive: when.sensitive } : {}),
    ...(typeof when.budgetUsedAtLeast === "number" &&
    Number.isFinite(when.budgetUsedAtLeast)
      ? { budgetUsedAtLeast: normalizePercent(when.budgetUsedAtLeast, 0) }
      : {}),
  };
  const model = typeof then.model === "string" ? then.model.trim() : "";
  const effort = typeof then.effort === "string" ? then.effort.trim() : "";
  const normalizedThen: RouteRuleThen = {
    providerId: then.providerId,
    ...(model ? { model: model.slice(0, 200) } : {}),
    ...(isRouteRuleTier(then.tier) ? { tier: then.tier } : {}),
    ...(effort ? { effort: effort.slice(0, 20) } : {}),
  };
  const id =
    typeof candidate.id === "string" && candidate.id.trim()
      ? candidate.id.trim().slice(0, 80)
      : `rule-${index + 1}`;
  return {
    id,
    when: normalizedWhen,
    then: normalizedThen,
    reason:
      typeof candidate.reason === "string"
        ? candidate.reason.trim().slice(0, 240)
        : "",
    enabled: candidate.enabled !== false,
  };
}

/**
 * Coerces any persisted or imported value into a well-formed profile. Unknown
 * or malformed fields fall back to the balanced starter rather than failing the
 * whole settings load: the router is a convenience, not a gate.
 */
export function validateProfile(value: unknown): AutoRoutingProfile {
  const starter = buildStarterProfile(DEFAULT_AUTO_ROUTING_PROFILE_ID);
  if (!value || typeof value !== "object") {
    return starter;
  }
  const candidate = value as Partial<AutoRoutingProfile> & {
    rules?: unknown;
    fallbacks?: unknown;
    eligibleModelsByProvider?: unknown;
    budgetGuard?: unknown;
    signals?: unknown;
    levels?: unknown;
  };
  const stance = STANCES.includes(candidate.stance as Stance)
    ? (candidate.stance as Stance)
    : starter.stance;
  const rawId = typeof candidate.id === "string" ? candidate.id.trim() : "";
  const rules = Array.isArray(candidate.rules)
    ? candidate.rules
        .map((entry, index) => normalizeRule(entry, index))
        .filter((entry): entry is RouteRule => entry !== null)
    : starter.rules;
  const seenRuleIds = new Set<string>();
  const dedupedRules = rules.map((entry) => {
    let id = entry.id;
    let suffix = 2;
    while (seenRuleIds.has(id)) {
      id = `${entry.id}-${suffix}`;
      suffix += 1;
    }
    seenRuleIds.add(id);
    return id === entry.id ? entry : { ...entry, id };
  });

  const fallbacks = buildDefaultFallbacks();
  if (candidate.fallbacks && typeof candidate.fallbacks === "object") {
    for (const providerId of listProviderIds()) {
      const entry = (candidate.fallbacks as Record<string, unknown>)[providerId];
      if (entry && typeof entry === "object") {
        const model = (entry as { model?: unknown }).model;
        const effort = (entry as { effort?: unknown }).effort;
        if (typeof model === "string" && model.trim()) {
          fallbacks[providerId] = {
            model: model.trim().slice(0, 200),
            ...(typeof effort === "string" && effort.trim()
              ? { effort: effort.trim().slice(0, 20) }
              : {}),
          };
        }
      }
    }
  }

  const eligibleModelsByProvider: Partial<Record<ProviderId, string[]>> = {};
  if (
    candidate.eligibleModelsByProvider &&
    typeof candidate.eligibleModelsByProvider === "object"
  ) {
    for (const providerId of listProviderIds()) {
      const models = normalizeEligibleModelList(
        (candidate.eligibleModelsByProvider as Record<string, unknown>)[providerId],
      );
      if (models.length > 0) {
        eligibleModelsByProvider[providerId] = models;
      }
    }
  }

  const stanceGuard = STANCE_BUDGET_GUARD[stance];
  const rawGuard = (candidate.budgetGuard ?? {}) as Partial<BudgetGuard>;
  const stepDownAt = normalizePercent(rawGuard.stepDownAt, stanceGuard.stepDownAt);
  const cheapestAt = Math.max(
    stepDownAt,
    normalizePercent(rawGuard.cheapestAt, stanceGuard.cheapestAt),
  );

  const rawSignals = (candidate.signals ?? {}) as Partial<RouterSignalToggles>;
  const defaults = buildDefaultSignalToggles();
  const signals: RouterSignalToggles = {
    // An explicit opt-out is honored from version 4, which first made
    // classification the default.
    classifier:
      typeof candidate.version === "number" && candidate.version >= 4 && typeof rawSignals.classifier === "boolean"
        ? rawSignals.classifier
        : defaults.classifier,
    skillRouting:
      typeof rawSignals.skillRouting === "boolean"
        ? rawSignals.skillRouting
        : defaults.skillRouting,
    budgetGuard:
      typeof rawSignals.budgetGuard === "boolean"
        ? rawSignals.budgetGuard
        : defaults.budgetGuard,
    safetyEscalation:
      typeof rawSignals.safetyEscalation === "boolean"
        ? rawSignals.safetyEscalation
        : defaults.safetyEscalation,
    providerSwitch:
      typeof rawSignals.providerSwitch === "boolean"
        ? rawSignals.providerSwitch
        : defaults.providerSwitch,
  };

  const levels: Partial<Record<RouteComplexity, RouteLevelSetting>> = {};
  if (candidate.levels && typeof candidate.levels === "object") {
    for (const complexity of ROUTE_COMPLEXITIES) {
      const setting = normalizeRouteLevelSetting(
        complexity,
        (candidate.levels as Record<string, unknown>)[complexity],
      );
      if (setting) {
        levels[complexity] = setting;
      }
    }
  }

  const id = rawId ? rawId.slice(0, 80) : starter.id;
  return {
    version: AUTO_ROUTING_PROFILE_VERSION,
    id,
    name:
      typeof candidate.name === "string" && candidate.name.trim()
        ? candidate.name.trim().slice(0, 80)
        : isStarterProfileId(id)
          ? STANCE_LABELS[stance]
          : i18n.t("common:labels.custom"),
    stance,
    rules: dedupedRules,
    fallbacks,
    eligibleModelsByProvider,
    budgetGuard: { stepDownAt, cheapestAt },
    signals,
    levels,
  };
}

export interface LegacyAutoRoutingSettings {
  autoRoutingUseClassifier?: unknown;
  autoRoutingObjective?: unknown;
  autoRoutingSafetyEscalation?: unknown;
  autoRoutingAllowProviderSwitch?: unknown;
  autoRoutingEligibleClaudeModels?: unknown;
  autoRoutingEligibleCodexModels?: unknown;
}

/**
 * Builds the current profile from legacy flags: the objective slider becomes a
 * stance, the switch toggles become signal toggles, and the eligible chip lists
 * carry over unchanged. The role table itself is the shared starter.
 */
export function migrateLegacyAutoSettings(
  settings: LegacyAutoRoutingSettings,
): AutoRoutingProfile {
  const stance = stanceFromObjective(
    typeof settings.autoRoutingObjective === "number"
      ? settings.autoRoutingObjective
      : undefined,
  );
  const starterId: StarterProfileId =
    stance === "cost-saver"
      ? "starter-cost-saver"
      : stance === "quality-first"
        ? "starter-quality-first"
        : "starter-balanced";
  const profile = buildStarterProfile(starterId);
  const defaults = profile.signals;
  const claude = normalizeEligibleModelList(settings.autoRoutingEligibleClaudeModels);
  const codex = normalizeStringList(settings.autoRoutingEligibleCodexModels);
  return {
    ...profile,
    eligibleModelsByProvider: {
      ...(claude.length > 0 ? { "claude-code": claude } : {}),
      ...(codex.length > 0 ? { codex } : {}),
    },
    signals: {
      ...defaults,
      // Model-first routing replaces the legacy opt-in behavior.
      classifier: true,
      safetyEscalation:
        typeof settings.autoRoutingSafetyEscalation === "boolean"
          ? settings.autoRoutingSafetyEscalation
          : defaults.safetyEscalation,
      providerSwitch:
        typeof settings.autoRoutingAllowProviderSwitch === "boolean"
          ? settings.autoRoutingAllowProviderSwitch
          : defaults.providerSwitch,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Resolution                                                                 */
/* -------------------------------------------------------------------------- */

export interface RouterSignals {
  /** Conservative capability floor when classification cannot establish scope. */
  uncertain?: boolean;
  newTask?: boolean;
  taskClass: TaskClass;
  /** See `RouteDomain`; absent when the work's domain is unclear. */
  domain?: RouteDomain;
  complexity: RouteComplexity;
  sensitive: boolean;
  /** Slash command or skill name detected at the prompt start, without `/`. */
  skill?: string;
  phase?: "plan" | "execute";
  fileContextCount: number;
  /** Tightest usage window of the provider currently running the task. */
  budgetUsedPercent?: number;
  budgetUsedPercentByProvider?: Partial<Record<ProviderId, number>>;
  providerAvailability?: Partial<Record<ProviderId, boolean>>;
  /**
   * Models whose own usage window is used up (Claude's Fable weekly, Codex's
   * Spark bucket) while their provider can still run other models. Auto
   * skips them like a model below the floor, so a capable model elsewhere is
   * chosen instead of one the send guard rejects.
   */
  exhaustedModelsByProvider?: Partial<Record<ProviderId, readonly string[]>>;
  /** Provider that produced the most recent assistant turn, when any. */
  lastAssistantProvider?: ProviderId | null;
  /**
   * Model that produced the most recent assistant turn, when any. Prompt
   * caches are model-scoped, so a primary route that changes this model
   * mid-task re-reads the whole conversation at the uncached rate.
   */
  lastAssistantModel?: string | null;
  /**
   * True when `lastAssistantModel` was not read from the history but assumed
   * from the task's current model (classifier fallback). Its cache is not
   * known to be warm, so it never holds the model.
   */
  lastAssistantModelInferred?: boolean;
  /** Epoch ms the most recent assistant turn finished; absent when unknown. */
  lastAssistantCompletedAt?: number | null;
  /** True when the conversation was compacted during or after that turn. */
  compactedSinceLastAssistant?: boolean;
  /**
   * True when this route is a task boundary, where the provider may change:
   * a task's first turn (no managed-provider assistant turn in its history)
   * or any delegated role. Absent, the primary infers it from
   * `lastAssistantProvider`.
   */
  boundary?: boolean;
  /**
   * The provider an agent asked to start on. Leads `any-eligible` at a task
   * boundary; a rule that names a provider outranks it.
   */
  preferredProvider?: ProviderId | "alternate-provider";
  /** Provider the task (or the primary, for delegated roles) runs on. */
  currentProviderId: ProviderId;
  /** Model the primary is pinned to; lets the advisor avoid answering itself. */
  currentModel?: string;
}

export interface ResolvedRoute {
  role: RouterRole;
  providerId: ProviderId;
  model: string;
  effort?: string;
  tier: RouteTier;
  taskClass: TaskClass;
  /** The level the route ran at, after the safety and uncertainty floors. */
  complexity: RouteComplexity;
  /** `null` when no rule matched and the provider fallback was used. */
  ruleId: string | null;
  reason: string;
  /** Effort step the stance applied: −1, 0 or +1 inside the level's range. */
  stanceShift: -1 | 0 | 1;
  /** 0 when the guard did not fire, −1 for step-down, −2 for cheapest. */
  budgetShift: 0 | -1 | -2;
  /**
   * True when the −1 step lowered effort instead of the rung because the
   * model keeps its prompt cache across effort changes.
   */
  budgetHeldModel: boolean;
  /**
   * True when the primary kept the previous turn's model instead of the
   * level's or the budget guard's pick, because the previous model's prompt
   * cache is still warm and the pick steps down or stays on the same rung.
   * The switch waits for the next boundary: a new task, a compaction, or the
   * cache cooling. A pick on a stronger rung is never held.
   */
  cacheHeldModel: boolean;
}

export interface ResolveRouteArgs {
  profile: AutoRoutingProfile;
  signals: RouterSignals;
  role: RouterRole;
  /** Clock for the prompt-cache warm check; defaults to `Date.now()`. */
  now?: number;
  /** Runtime-advertised models for providers whose catalog is not static. */
  runtimeModelsByProvider?: Partial<Record<ProviderId, readonly string[]>>;
  exclusiveModelsByProvider?: Partial<Record<ProviderId, readonly string[]>>;
}

function providerCatalog(
  providerId: ProviderId,
  runtimeModels: readonly string[] | undefined,
) {
  const catalog = getSdkModelOptions({ providerId }) as readonly string[];
  if (runtimeModels && runtimeModels.length > 0) {
    return [...new Set([...catalog, ...runtimeModels])];
  }
  return [...catalog];
}

/** Eligible models for a provider, ordered strongest rung first. */
export function listEligibleRouteModels(args: {
  profile: AutoRoutingProfile;
  providerId: ProviderId;
  runtimeModels?: readonly string[];
  exclusiveModels?: readonly string[];
}) {
  const configured = args.profile.eligibleModelsByProvider[args.providerId] ?? [];
  const catalog = providerCatalog(args.providerId, args.runtimeModels);
  const canonical = canonicalApiConnectionModelId;
  const exclusive = args.exclusiveModels;
  // A stored allow-list moves a previous model onto its successor, while a
  // connection can still offer only the previous one (`openai/gpt-6.2-astra`).
  // An allowed model the connection does not offer admits its same-rung
  // predecessor or successor instead, so that connection model stays eligible.
  const sameRung = (model: string) => upgradePinnedRouteModel(canonical(model));
  const admits = (allowed: string, model: string) =>
    canonical(allowed) === canonical(model) ||
    (sameRung(allowed) === sameRung(model) &&
      !exclusive?.some((offered) => canonical(offered) === canonical(allowed)));
  const candidates = exclusive !== undefined
    ? exclusive.filter((model) => configured.length === 0 || configured.some((allowed) => admits(allowed, model)))
    : configured.length > 0
    ? configured
    : catalog.filter((model) => !AUTO_ROUTING_OPT_IN_MODELS.has(model));
  return [...candidates].sort(
    (left, right) =>
      routeTierIndex(resolveRouteTierForModel(left)) -
      routeTierIndex(resolveRouteTierForModel(right)),
  );
}

function pickModelForTier(args: {
  models: readonly string[];
  tier: RouteTier;
}): { model: string; tier: RouteTier } | null {
  if (args.models.length === 0) {
    return null;
  }
  const requested = routeTierIndex(args.tier);
  let best: { model: string; tier: RouteTier; distance: number } | null = null;
  for (const model of args.models) {
    const tier = resolveRouteTierForModel(model);
    const distance = Math.abs(routeTierIndex(tier) - requested);
    if (
      !best ||
      distance < best.distance ||
      // Tie: prefer the stronger rung so a step-down never lands weaker than
      // asked when an equally near stronger model exists.
      (distance === best.distance && routeTierIndex(tier) < routeTierIndex(best.tier))
    ) {
      best = { model, tier, distance };
    }
  }
  return best ? { model: best.model, tier: best.tier } : null;
}

function shiftTierWithinModels(args: {
  models: readonly string[];
  tier: RouteTier;
  shift: number;
}): RouteTier {
  const available = args.models.map((model) =>
    routeTierIndex(resolveRouteTierForModel(model)),
  );
  const min = available.length > 0 ? Math.min(...available) : 0;
  const max = available.length > 0 ? Math.max(...available) : ROUTE_TIERS.length - 1;
  // Rungs run strongest-first, so a +1 (stronger) step lowers the index.
  const index = clampIndex(routeTierIndex(args.tier) - args.shift, min, max);
  return ROUTE_TIERS[index] ?? args.tier;
}

function shiftEffort(args: {
  providerId: ProviderId;
  model: string;
  effort: string;
  shift: number;
}): string {
  const scale =
    args.providerId === "codex" ? CODEX_EFFORT_SCALE : CLAUDE_EFFORT_SCALE;
  const current = Math.max(0, (scale as readonly string[]).indexOf(args.effort));
  const next = clampIndex(current + args.shift, 0, scale.length - 1);
  return scale[next] ?? args.effort;
}

function resolveEffort(args: {
  providerId: ProviderId;
  model: string;
  requested: string | undefined;
  tier: RouteTier;
  shift: number;
}): string | undefined {
  if (args.providerId !== "claude-code" && args.providerId !== "codex") {
    return undefined;
  }
  if (MODELS_WITHOUT_EFFORT.has(args.model)) {
    return undefined;
  }
  // The router's own ladder is the source of truth for tier-only rules; the
  // catalog default only backstops a value the provider scale rejects.
  const base = args.requested ?? DEFAULT_EFFORT_BY_ROUTE_TIER[args.tier];
  const shifted = args.shift === 0
    ? base
    : shiftEffort({ ...args, effort: base });
  if (args.providerId === "claude-code") {
    const clamped = shifted === "ultra" ? "max" : shifted;
    return (CLAUDE_EFFORT_SCALE as readonly string[]).includes(clamped)
      ? clamped
      : resolveDefaultClaudeEffortForModel({ model: args.model });
  }
  const codexEffort = (CODEX_EFFORT_SCALE as readonly string[]).includes(shifted)
    ? (shifted as (typeof CODEX_EFFORT_SCALE)[number])
    : resolveDefaultCodexEffortForModel({ model: args.model });
  const clamped = clampCodexEffortToModel({ model: args.model, effort: codexEffort });
  return clamped === "minimal" ? "low" : clamped;
}

function otherProvider(providerId: ProviderId): ProviderId {
  return providerId === "codex" ? "claude-code" : "codex";
}

function isAvailable(
  providerId: ProviderId,
  availability: RouterSignals["providerAvailability"],
) {
  return availability?.[providerId] !== false;
}

function ruleMatches(args: {
  rule: RouteRule;
  role: RouterRole;
  signals: RouterSignals;
  skillRouting: boolean;
}) {
  const { when } = args.rule;
  if (!args.rule.enabled) {
    return false;
  }
  if ((when.role ?? "primary") !== args.role) {
    return false;
  }
  if (when.taskClass && when.taskClass !== args.signals.taskClass) {
    return false;
  }
  if (when.domain && when.domain !== args.signals.domain) {
    return false;
  }
  if (when.skill && when.skill.length > 0) {
    if (!args.skillRouting || !args.signals.skill) {
      return false;
    }
    if (!when.skill.includes(args.signals.skill.toLowerCase())) {
      return false;
    }
  }
  if (when.complexity && when.complexity !== args.signals.complexity) {
    return false;
  }
  if (typeof when.sensitive === "boolean" && when.sensitive !== args.signals.sensitive) {
    return false;
  }
  if (typeof when.budgetUsedAtLeast === "number") {
    const used = args.signals.budgetUsedPercent;
    if (typeof used !== "number" || used < when.budgetUsedAtLeast) {
      return false;
    }
  }
  return true;
}

/**
 * Provider the turn is pinned to: the one that answered last for the primary,
 * the primary's own for delegated roles.
 */
function resolvePinnedProvider(signals: RouterSignals, role: RouterRole): ProviderId {
  return role === "primary"
    ? (signals.lastAssistantProvider ?? signals.currentProviderId)
    : signals.currentProviderId;
}

interface ProviderCandidates {
  candidates: ProviderId[];
  /** Provider a rule asked for; the turn stays pinned until the next task. */
  deferredProvider: ProviderId | null;
  /** The agent's preferred provider, when it cannot run the turn. */
  unavailablePreferred: ProviderId | null;
}

/**
 * Providers to try, in order, for a rule's selector.
 *
 * A provider change is a task-boundary decision. A rule that names a concrete
 * provider or `alternate-provider` moves the turn only at a boundary (a
 * task's first turn, or any delegated role), when the profile's provider
 * switch lets Auto change provider inside a task too, or when the pinned
 * provider cannot run the turn. Otherwise the turn stays on the pinned
 * provider and the rule's provider is reported as deferred to the next task.
 * `any-eligible` stays on the pinned provider; an agent's preferred provider
 * leads it under the same conditions, and a preferred provider that cannot
 * run the turn is reported rather than followed. A rule that names a
 * provider outranks the preference.
 *
 * Availability is not a preference: an uninstalled or usage-exhausted
 * provider cannot run the turn, so Auto fails over to one that can rather
 * than resolving to no candidate at all.
 */
function resolveProviderCandidates(args: {
  selector: RouteProviderSelector;
  signals: RouterSignals;
  role: RouterRole;
  providerSwitch: boolean;
}): ProviderCandidates {
  const { signals } = args;
  const pinned = resolvePinnedProvider(signals, args.role);
  const availability = signals.providerAvailability;
  const boundary =
    args.role !== "primary" || (signals.boundary ?? signals.lastAssistantProvider == null);
  const mayChangeProvider =
    boundary || args.providerSwitch || !isAvailable(pinned, availability);
  const ordered = (preferred: ProviderId[]) => {
    const rest = listProviderIds().filter((id) => !preferred.includes(id));
    return [...new Set([...preferred, ...rest])].filter((id) => isAvailable(id, availability));
  };
  // Delegated roles only run on the two managed providers; the alternate of
  // an unmanaged primary is whichever managed provider is available first.
  const alternate =
    pinned === "claude-code" || pinned === "codex"
      ? otherProvider(pinned)
      : "claude-code";
  const result = (
    candidates: ProviderId[],
    extra: Partial<Omit<ProviderCandidates, "candidates">> = {},
  ): ProviderCandidates => ({
    candidates,
    deferredProvider: null,
    unavailablePreferred: null,
    ...extra,
  });

  if (args.selector === "any-eligible") {
    const stay =
      args.providerSwitch || !isAvailable(pinned, availability)
        ? ordered([pinned])
        : [pinned];
    const preferred =
      signals.preferredProvider === "alternate-provider"
        ? alternate
        : (signals.preferredProvider ?? null);
    if (!preferred || preferred === pinned || !(boundary || args.providerSwitch)) {
      return result(stay);
    }
    return isAvailable(preferred, availability)
      ? result(ordered([preferred, pinned]))
      : result(stay, { unavailablePreferred: preferred });
  }

  const target = args.selector === "alternate-provider" ? alternate : args.selector;
  if (!mayChangeProvider && target !== pinned) {
    return result([pinned], { deferredProvider: target });
  }
  if (args.selector === "alternate-provider") {
    return result(ordered([alternate, otherProvider(alternate)]));
  }
  if (!isAvailable(target, availability)) {
    return result(ordered([pinned]));
  }
  return result([target]);
}

function isManagedProvider(providerId: ProviderId) {
  return providerId === "claude-code" || providerId === "codex";
}

function eligibleForRole(role: RouterRole, providerId: ProviderId) {
  // Advisors and delegates only run on the managed providers.
  if (role === "advisor" || role === "delegate") {
    return providerId === "claude-code" || providerId === "codex";
  }
  return true;
}

function requiresQualityFirstStandard(args: { stance: Stance; role: RouterRole; taskClass: TaskClass }) {
  return args.stance === "quality-first" && args.role === "primary"
    && (args.taskClass === "implement" || args.taskClass === "review");
}

/** The preference's hard floor, also carried through subsequent adaptive selection. */
export function resolveAutoRoutingMinimumTier(args: { stance: Stance; role: RouterRole; taskClass: TaskClass }): RouteTier | undefined {
  return requiresQualityFirstStandard(args) ? getRouteLevel("medium").floor : undefined;
}

/** The level a turn routes at, after the quality, safety and uncertainty floors. */
export function resolveEffectiveComplexity(args: {
  signals: Pick<RouterSignals, "complexity" | "sensitive" | "uncertain" | "taskClass">;
  stance: Stance;
  role: RouterRole;
  safetyEscalation: boolean;
}): RouteComplexity {
  let complexity = args.signals.complexity;
  if (args.role !== "primary") {
    return complexity;
  }
  if (requiresQualityFirstStandard({ stance: args.stance, role: args.role, taskClass: args.signals.taskClass })) {
    complexity = maxComplexity(complexity, "medium");
  }
  // Unclear scope keeps an ordinary capable route rather than a light one.
  if (args.signals.uncertain) {
    complexity = maxComplexity(complexity, "medium");
  }
  // A sensitive change needs care (effort), not necessarily the frontier.
  if (args.signals.sensitive && args.safetyEscalation) {
    complexity = maxComplexity(complexity, "high");
  }
  return complexity;
}

function clampEffortToRange(args: {
  providerId: ProviderId;
  effort: string;
  requested: string;
  range: readonly [string, string];
}): string {
  const scale = (args.providerId === "codex" ? CODEX_EFFORT_SCALE : CLAUDE_EFFORT_SCALE) as readonly string[];
  const index = (value: string) => Math.max(0, scale.indexOf(value));
  // The range bounds the stance, never the rule's own choice.
  const low = Math.min(index(args.range[0]), index(args.requested));
  const high = Math.max(index(args.range[1]), index(args.requested));
  return scale[clampIndex(index(args.effort), low, high)] ?? args.effort;
}

function noRouteMessage(complexity: RouteComplexity, floor: RouteTier) {
  return i18n.t("providers:autoRoutingProfile.noAvailableAllowedModelMeetsThis", { value1: ROUTE_COMPLEXITY_LABELS[complexity], value2: ROUTE_TIER_LABELS[floor] });
}

/**
 * Pure resolution: signals × role table × stance → provider, model, effort.
 * No network, no store access, so the Settings dry-run tester can call it on
 * every keystroke and tests can pin every branch.
 *
 * The level decides the rung; the stance moves effort inside the level's
 * range; the budget guard lowers effort or the rung, never below the level's
 * floor. When the provider running the task has no allowed model that meets
 * the floor (an unmanaged provider, or a narrow allow list), Auto hands the
 * turn to an available provider that does, whether or not switching is on.
 */
export function resolveRoute(args: ResolveRouteArgs): ResolvedRoute {
  const exhausted = args.signals.exhaustedModelsByProvider;
  if (!exhausted || Object.values(exhausted).every((models) => !models?.length)) {
    return resolveRouteOnce(args);
  }
  try {
    return resolveRouteOnce(args);
  } catch {
    // Every capable model is used up: route as before and let the account
    // usage guard report the block with its reset time.
    const { exhaustedModelsByProvider: _exhausted, ...signals } = args.signals;
    return resolveRouteOnce({ ...args, signals });
  }
}

function resolveRouteOnce(args: ResolveRouteArgs): ResolvedRoute {
  const { profile, signals, role } = args;
  const stance = applyStance(profile);
  const complexity = resolveEffectiveComplexity({
    signals,
    stance: stance.stance,
    role,
    safetyEscalation: profile.signals.safetyEscalation,
  });
  const level = getProfileRouteLevel(profile, complexity);
  // Custom levels and explicit light rules cannot weaken this preference's floor.
  const qualityFirstStandard = requiresQualityFirstStandard({ stance: stance.stance, role, taskClass: signals.taskClass });
  const minimumTier: RouteTier = role !== "primary" ? "light" : qualityFirstStandard
    ? ROUTE_TIERS[Math.min(routeTierIndex(level.floor), routeTierIndex(getRouteLevel("medium").floor))]!
    : level.floor;
  const satisfiesFloor = (model: string) => routeTierIndex(resolveRouteTierForModel(model)) <= routeTierIndex(minimumTier);
  // Each candidate is judged on its own usage window. `budgetUsedPercent`
  // describes the pinned provider, so it only stands in for that one.
  const pinnedProvider = resolvePinnedProvider(signals, role);
  const resolveBudget = (
    providerId: ProviderId,
  ): { used: number | undefined; shift: ResolvedRoute["budgetShift"] } => {
    const used =
      signals.budgetUsedPercentByProvider?.[providerId] ??
      (providerId === pinnedProvider ? signals.budgetUsedPercent : undefined);
    if (!profile.signals.budgetGuard || typeof used !== "number") {
      return { used, shift: 0 };
    }
    return {
      used,
      shift: used >= profile.budgetGuard.cheapestAt
        ? -2
        : used >= profile.budgetGuard.stepDownAt
          ? -1
          : 0,
    };
  };

  // An agent's preferred provider outranks the global strength table, so a
  // strength rule is passed over while the agent names one; the level rules
  // behind it still pick the model and let the preference lead.
  const matched = profile.rules.find((entry) =>
    !(signals.preferredProvider && isStrengthRule(entry)) &&
    ruleMatches({
      rule: entry,
      role,
      signals: { ...signals, complexity },
      skillRouting: profile.signals.skillRouting,
    }),
  );

  const selector: RouteProviderSelector = matched?.then.providerId ?? "any-eligible";
  const providerCandidates = resolveProviderCandidates({
    selector,
    signals,
    role,
    providerSwitch: profile.signals.providerSwitch,
  });
  const candidates = providerCandidates.candidates.filter((providerId) =>
    eligibleForRole(role, providerId),
  );
  // Capability failover: providers outside the preferred set, tried only when
  // none of the preferred ones has an allowed model that meets the floor.
  const failover = listProviderIds()
    .filter((providerId) =>
      !candidates.includes(providerId)
      && isAvailable(providerId, signals.providerAvailability)
      && eligibleForRole(role, providerId))
    .sort((left, right) => Number(isManagedProvider(right)) - Number(isManagedProvider(left)));

  const reasonParts: string[] = [];
  if (qualityFirstStandard && signals.complexity === "low") {
    reasonParts.push(i18n.t("providers:autoRoutingProfile.qualityFirstStandardFloor"));
  }
  if (role === "primary" && signals.uncertain && complexity !== signals.complexity) {
    reasonParts.push(i18n.t("providers:autoRoutingProfile.unclearScopeRoutesAsStandardWork"));
  }
  if (role === "primary" && signals.sensitive && profile.signals.safetyEscalation && complexity !== signals.complexity) {
    reasonParts.push(i18n.t("providers:autoRoutingProfile.aSensitiveChangeRoutesAsComplex"));
  }
  if (providerCandidates.unavailablePreferred) {
    reasonParts.push(
      i18n.t("providers:autoRoutingProfile.preferredProviderUnavailable", {
        provider: getProviderLabel({ providerId: providerCandidates.unavailablePreferred }),
      }),
    );
  }
  const baseReason = matched?.reason ?? "";
  const firstChoice = candidates[0] ?? signals.lastAssistantProvider ?? signals.currentProviderId;

  for (const providerId of [...candidates, ...failover]) {
    const { used: budgetUsed, shift: budgetShift } = resolveBudget(providerId);
    const allowedModels = listEligibleRouteModels({
      profile,
      providerId,
      runtimeModels: args.runtimeModelsByProvider?.[providerId],
      exclusiveModels: args.exclusiveModelsByProvider?.[providerId],
    });
    const exhaustedModels = signals.exhaustedModelsByProvider?.[providerId] ?? [];
    const models = allowedModels.filter(
      (model) => satisfiesFloor(model) && !exhaustedModels.includes(model),
    );
    if (models.length === 0) {
      continue;
    }
    if (role === "advisor" && signals.currentModel) {
      // A second opinion from the same model is not a second opinion.
      const others = models.filter((model) => model !== signals.currentModel);
      if (others.length > 0) {
        models.splice(0, models.length, ...others);
      }
    }
    const failedOver = !candidates.includes(providerId);

    let tier: RouteTier;
    let model: string;
    let budgetHeldModel = false;
    let budgetReason: string | null = null;
    if (budgetShift === -2) {
      const cheapest = pickModelForTier({ models, tier: "light" });
      if (!cheapest) {
        continue;
      }
      tier = cheapest.tier;
      model = cheapest.model;
      budgetReason = i18n.t("providers:autoRoutingProfile.usageIsAtSoTheLeast", { value1: Math.round(budgetUsed ?? 0) });
    } else {
      const ruleTier = matched?.then.tier;
      const requestedTier: RouteTier =
        ruleTier === FOLLOW_LEVEL_TIER
          ? level.tier
          : ruleTier ??
            (matched?.then.model
              ? resolveRouteTierForModel(matched.then.model)
              : resolveRouteTierForModel(profile.fallbacks[providerId]?.model ?? models[0] ?? ""));
      const pickAt = (shift: number) => {
        const explicitModel =
          matched?.then.model && models.includes(matched.then.model) && shift === 0
            ? matched.then.model
            : null;
        if (explicitModel) {
          return { model: explicitModel, tier: resolveRouteTierForModel(explicitModel) };
        }
        const shiftedTier = shiftTierWithinModels({ models, tier: requestedTier, shift });
        return pickModelForTier({ models, tier: shiftedTier });
      };
      const levelPick = pickAt(0);
      if (!levelPick) {
        continue;
      }
      // Effort first: when the pick keeps its cache across effort changes,
      // the guard lowers effort and leaves the model alone.
      budgetHeldModel =
        budgetShift === -1 && CACHE_PRESERVING_EFFORT_MODELS.has(levelPick.model);
      const picked = budgetHeldModel || budgetShift === 0 ? levelPick : pickAt(budgetShift);
      if (!picked) {
        continue;
      }
      model = picked.model;
      tier = picked.tier;
      if (budgetShift === -1) {
        budgetReason = budgetHeldModel
          ? i18n.t("providers:autoRoutingProfile.usageIsAtSoEffortStepped", { value1: Math.round(budgetUsed ?? 0) })
          : i18n.t("providers:autoRoutingProfile.usageIsAtSoTheRoute", { value1: Math.round(budgetUsed ?? 0) });
      }
    }

    // Cache hold. Each model has its own prompt cache, so a model change
    // mid-task re-reads the whole conversation at the cache-write rate, which
    // for a long task outweighs what a cheaper or same-rung model saves on
    // one turn. A step-up is different: a final pick (after the budget guard)
    // on a stronger rung than the previous model means that model is not
    // capable enough for the work, so it switches now, warm cache or not,
    // with or without a safety escalation. While the previous turn's cache
    // is warm the primary keeps its model only when the final pick steps
    // down (the budget guard's steps and the -2 ceiling included) or moves
    // to another model on the same rung; that switch waits for the next
    // boundary: a new task, a compaction, or the cache cooling. Also
    // immediate: a provider change (availability or capability failover), a
    // previous model no longer allowed, and pins, which never reach Auto.
    const lastModel = signals.lastAssistantModel?.trim();
    const lastTier = lastModel ? resolveRouteTierForModel(lastModel) : null;
    // Rungs run strongest-first, so a lower index is a stronger rung.
    const stepsUp = lastTier !== null && routeTierIndex(tier) < routeTierIndex(lastTier);
    // An inferred previous model (classifier fallback) is a guess, not the
    // model whose cache is warm, so it never holds; an unknown previous model
    // is a boundary. The uncertain floor in the complexity still keeps the
    // route from dropping to a light model.
    const lastCacheWarm =
      !signals.lastAssistantModelInferred &&
      Boolean(lastModel && allowedModels.includes(lastModel)) &&
      isPromptCacheWarm({
        providerId,
        lastCompletedAt: signals.lastAssistantCompletedAt,
        compactedSince: signals.compactedSinceLastAssistant,
        now: args.now ?? Date.now(),
      });
    // A model change inside the task while the previous model's cache is warm.
    const warmModelChange = Boolean(
      role === "primary" &&
      !signals.newTask &&
      lastModel &&
      lastTier &&
      lastModel !== model &&
      signals.lastAssistantProvider === providerId &&
      lastCacheWarm,
    );
    const cacheHeldModel = warmModelChange && !stepsUp;
    if (cacheHeldModel && lastModel && lastTier) {
      const target = toHumanModelName({ model });
      const kept = toHumanModelName({ model: lastModel });
      model = lastModel;
      tier = lastTier;
      // Only the budget guard's model change waits. Whether its effort step
      // still applies depends on the model actually kept: one that keeps its
      // cache across effort changes steps effort down now.
      budgetHeldModel = budgetShift < 0 && CACHE_PRESERVING_EFFORT_MODELS.has(lastModel);
      if (budgetReason && budgetHeldModel) {
        reasonParts.push(
          i18n.t("providers:autoRoutingProfile.usageIsAtSoEffortStepped", { value1: Math.round(budgetUsed ?? 0) }),
          i18n.t("providers:autoRoutingProfile.cacheHoldDeferredSwitch", { kept, target }),
        );
      } else if (budgetReason) {
        reasonParts.push(
          i18n.t("providers:autoRoutingProfile.cacheHoldDeferredBudget", {
            usage: Math.round(budgetUsed ?? 0),
            kept,
            target,
          }),
        );
      } else {
        reasonParts.push(i18n.t("providers:autoRoutingProfile.cacheHoldDeferredSwitch", { kept, target }));
      }
    } else {
      if (budgetReason) {
        reasonParts.push(budgetReason);
      }
      if (warmModelChange && lastModel) {
        reasonParts.push(
          i18n.t("providers:autoRoutingProfile.cacheWarmStepUp", {
            previous: toHumanModelName({ model: lastModel }),
            target: toHumanModelName({ model }),
          }),
        );
      }
    }

    if (failedOver) {
      reasonParts.push(
        i18n.t("providers:autoRoutingProfile.hasNoAllowedModelForWork", { value1: getProviderLabel({ providerId: firstChoice }), value2: ROUTE_COMPLEXITY_LABELS[complexity].toLowerCase(), value3: getProviderLabel({ providerId }) }),
      );
    } else if (providerCandidates.deferredProvider) {
      reasonParts.push(
        i18n.t("providers:autoRoutingProfile.staysOnProviderInsideTask", {
          provider: getProviderLabel({ providerId }),
          other: getProviderLabel({ providerId: providerCandidates.deferredProvider }),
        }),
      );
    }

    const requestedEffort = matched?.then.effort ?? (matched ? undefined : profile.fallbacks[providerId]?.effort);
    // A primary turn whose rule names no effort takes the level's own effort
    // for the preference: the low end for Cost-saver, the recommended effort
    // for Balanced, the high end for Quality-first. The hard budget ceiling
    // ignores the preference and runs the recommended effort.
    const levelOwnsEffort = role === "primary" && requestedEffort === undefined;
    const levelEffort = levelOwnsEffort
      ? budgetShift === -2 || stance.shift === 0
        ? level.effort
        : level.effortRange[stance.shift < 0 ? 0 : 1]
      : requestedEffort;
    // Budget pressure lowers effort instead of the model on a model that keeps
    // its cache across effort changes, held or picked; only the model change
    // waits.
    const budgetEffortStep = budgetHeldModel ? -1 : 0;
    let effort = resolveEffort({
      providerId,
      model,
      requested: levelEffort,
      tier,
      shift: budgetShift === -2
        ? budgetEffortStep
        : (levelOwnsEffort ? 0 : stance.shift) + budgetEffortStep,
    });
    if (effort && !levelOwnsEffort && role === "primary" && budgetShift === 0 && stance.shift !== 0) {
      effort = clampEffortToRange({
        providerId,
        effort,
        requested: levelEffort ?? effort,
        range: level.effortRange,
      });
      if (providerId === "codex") {
        const clamped = clampCodexEffortToModel({ model, effort: effort as (typeof CODEX_EFFORT_SCALE)[number] });
        effort = clamped === "minimal" ? "low" : clamped;
      }
    }

    return {
      role,
      providerId,
      model,
      ...(effort ? { effort } : {}),
      tier,
      taskClass: signals.taskClass,
      complexity,
      ruleId: matched?.id ?? null,
      reason: [baseReason || (matched ? "" : i18n.t("providers:autoRoutingProfile.noRuleMatchedIsTheProvider", { value1: toHumanModelName({ model }) })), ...reasonParts]
        .filter(Boolean)
        .join(" "),
      stanceShift: stance.shift,
      budgetShift,
      budgetHeldModel,
      cacheHeldModel,
    };
  }

  throw new Error(noRouteMessage(complexity, minimumTier));
}

/**
 * What each level resolves to on one provider under the current profile, for
 * the Settings overview. A level with no allowed model reports the reason.
 */
export function previewRouteLevels(args: {
  profile: AutoRoutingProfile;
  providerId: ProviderId;
  runtimeModels?: readonly string[];
  exclusiveModels?: readonly string[];
}): Array<{ level: RouteLevel; route: ResolvedRoute | null; error: string | null }> {
  // Preview only the provider's own models: no failover, no history.
  const availability = Object.fromEntries(
    listProviderIds().map((providerId) => [providerId, providerId === args.providerId]),
  ) as Partial<Record<ProviderId, boolean>>;
  return listProfileRouteLevels(args.profile).map((level) => {
    try {
      const route = resolveRoute({
        profile: { ...args.profile, signals: { ...args.profile.signals, budgetGuard: false } },
        role: "primary",
        signals: {
          taskClass: "implement",
          complexity: level.complexity,
          sensitive: false,
          fileContextCount: 0,
          currentProviderId: args.providerId,
          providerAvailability: availability,
        },
        ...(args.runtimeModels ? { runtimeModelsByProvider: { [args.providerId]: args.runtimeModels } } : {}),
        ...(args.exclusiveModels ? { exclusiveModelsByProvider: { [args.providerId]: args.exclusiveModels } } : {}),
      });
      return { level, route, error: null };
    } catch (error) {
      return { level, route: null, error: error instanceof Error ? error.message : i18n.t("providers:autoRoutingProfile.noRoute") };
    }
  });
}

export function buildRoleSignals(args: {
  currentProviderId: ProviderId;
  currentModel?: string;
  taskClass?: TaskClass;
  budgetUsedPercent?: number;
  providerAvailability?: RouterSignals["providerAvailability"];
}): RouterSignals {
  return {
    taskClass: args.taskClass ?? "implement",
    complexity: "medium",
    sensitive: false,
    fileContextCount: 0,
    currentProviderId: args.currentProviderId,
    ...(args.currentModel ? { currentModel: args.currentModel } : {}),
    ...(typeof args.budgetUsedPercent === "number"
      ? { budgetUsedPercent: args.budgetUsedPercent }
      : {}),
    ...(args.providerAvailability
      ? { providerAvailability: args.providerAvailability }
      : {}),
  };
}

/**
 * Default provider, model and effort for a delegated task. Exposed so
 * the delegation form can seed its draft from the same table the composer uses.
 */
export function resolveDelegateDefaults(
  profile: AutoRoutingProfile,
  args: { provider: ProviderId; primaryModel?: string; budgetUsedPercent?: number },
): { providerId: ProviderId; model: string; effort?: string; reason: string } {
  const route = resolveRoute({
    profile,
    role: "delegate",
    signals: buildRoleSignals({
      currentProviderId: args.provider,
      currentModel: args.primaryModel,
      budgetUsedPercent: args.budgetUsedPercent,
    }),
  });
  return {
    providerId: route.providerId,
    model: route.model,
    ...(route.effort ? { effort: route.effort } : {}),
    reason: route.reason,
  };
}

/** `Opus 5 · High` style label for pills and summaries. */
export function formatResolvedRouteLabel(route: Pick<ResolvedRoute, "model" | "effort">) {
  const name = toHumanModelName({ model: route.model }).replace(/^Claude /, "");
  const effort = route.effort
    ? `${route.effort.slice(0, 1).toUpperCase()}${route.effort.slice(1)}`
    : null;
  return effort ? `${name} · ${effort}` : name;
}
