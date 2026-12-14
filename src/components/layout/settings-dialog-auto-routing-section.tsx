import { I18N_NAMESPACES, useTranslation, i18n } from "@/i18n";
import { Fragment, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui";
import { PromptTextarea } from "@/components/ai-elements/PromptTextarea";
import { Button } from "@/components/aui/components/Button";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { VisuallyHidden } from "@/components/aui/components/VisuallyHidden";
import { formatRuleConditions, RouteFlow } from "@/components/auto-routing";
import { formatEffortLabel } from "@/lib/delegation/format";
import { SettingsAdvancedDisclosure } from "./settings-dialog-advanced-disclosure";
import { ConfirmDialog } from "./ConfirmDialog";
import { accountStyles } from "./provider-accounts.styles";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AUTO_ROUTING_OPT_IN_MODELS,
  cloneProfileAsCustom,
  buildRoleTableGroups,
  buildStarterRules,
  FOLLOW_LEVEL_TIER,
  formatResolvedRouteLabel,
  getProfileRouteLevel,
  isRouteLevelCustomized,
  isStarterProfileId,
  listEligibleRouteModels,
  previewRouteLevels,
  resolveRoute,
  ROUTE_COMPLEXITIES,
  ROUTE_COMPLEXITY_LABELS,
  ROUTE_LEVEL_EFFORTS,
  ROUTE_TIER_LABELS,
  ROUTE_TIERS,
  ROUTER_ROLE_LABELS,
  SELECTABLE_ROUTER_ROLES,
  STANCE_DESCRIPTIONS,
  STANCE_LABELS,
  STANCES,
  TASK_CLASS_LABELS,
  TASK_CLASSES,
  withRouteLevel,
  withStance,
  type AutoRoutingProfile,
  type RouteComplexity,
  type RouteLevel,
  type RouteLevelEffort,
  type RouteLevelSetting,
  type RouteTier,
  type RouteProviderSelector,
  type RouteRule,
  type RouteRuleTier,
  type RouterRole,
  type Stance,
  type TaskClass,
} from "@/lib/providers/auto-routing-profile";
import {
  formatModelPrice,
  getProviderLabel,
  getSdkModelOptions,
  listProviderIds,
  toHumanModelName,
} from "@/lib/providers/model-catalog";
import type { ProviderId } from "@/lib/providers/provider.types";
import { useProviderModelCatalogs } from "@/lib/providers/use-provider-model-catalogs";
import { useProviderAccounts } from "@/lib/providers/use-provider-accounts";
import { exclusiveGatewayModels } from "@/lib/providers/api-connection-routing";
import {
  computeRouterSignals,
  formatAutoRoutingSignalSummary,
  summarizeRouterSignals,
} from "@/lib/routing/auto-routing";
import { useAppStore } from "@/store/app.store";
import { sx } from "@/components/aui/utils/stylex";
import {
  ChoiceButtons,
  DraftInput,
  LabeledField,
  SectionStack,
  SettingsCard,
  SwitchField,
  ToggleChipGroup,
  SETTINGS_LIST_SWITCH_SIZE,
} from "./settings-dialog.shared";
import { SearchablePicker } from "./settings-searchable-picker";
import { modelPickerOptions } from "@/components/ai-elements/model-picker-options";
import { autoRoutingSectionStyles as styles } from "./settings-dialog-auto-routing-section.styles";
import { SettingsAutoRoutingWizard } from "./settings-dialog-auto-routing-wizard";
import { SettingsProviderStrengths } from "./settings-dialog-provider-strengths";
import { RoutingDecisionField } from "./RoutingDecisionField";
import type { UsageSample } from "@/lib/providers/auto-routing-wizard";
import {
  keepSavedProviderVisible,
  useSettingsVisibleProviderIds,
} from "./settings-provider-visibility";

export const AUTO_ROUTING_SETTING_FIELD_ID = "settings-field-auto-routing";
export const ROUTING_DECISION_SETTING_FIELD_ID = "settings-field-routing-decision";

function GlobalRoutingDecisionField() {
  const value = useAppStore((state) => state.settings.routingDecision);
  const updateSettings = useAppStore((state) => state.updateSettings);
  return <RoutingDecisionField value={value} onChange={(routingDecision) => { if (routingDecision) updateSettings({ patch: { routingDecision } }); }} />;
}

const ANY_VALUE = "__any__";
const DEFAULT_VALUE = "__default__";
const PROVIDER_SELECTORS: ReadonlyArray<{ value: RouteProviderSelector; label: string }> = [
  { value: "any-eligible", get label() { return i18n.t("settingsConnections:settingsDialogAutoRoutingSection.sameProviderAsTheTask"); } },
  { value: "alternate-provider", get label() { return i18n.t("settingsConnections:settingsDialogAutoRoutingSection.theOtherProvider"); } },
  ...listProviderIds().map((providerId) => ({
    value: providerId,
    label: getProviderLabel({ providerId }),
  })),
];
const EFFORT_VALUES = ["low", "medium", "high", "xhigh", "max", "ultra"] as const;
const ROLE_HINTS: Readonly<Record<RouterRole, string>> = {
  get primary() { return i18n.t("settingsConnections:settingsDialogAutoRoutingSection.theTaskSOwnTurnsRules"); },
  get advisor() { return i18n.t("settingsConnections:settingsDialogAutoRoutingSection.noLongerUsedSecondOpinionsRun"); },
  get worker() { return i18n.t("settingsConnections:settingsDialogAutoRoutingSection.noLongerUsedSubagentsRunOn"); },
  get delegate() { return i18n.t("settingsConnections:settingsDialogAutoRoutingSection.seedsTheModelAndEffortA"); },
};
const EMPTY_ROLE_HINTS: Readonly<Record<(typeof SELECTABLE_ROUTER_ROLES)[number], string>> = {
  get primary() { return i18n.t("settingsConnections:settingsDialogAutoRoutingSection.noRulesEachTurnUsesThe"); },
  get delegate() { return i18n.t("settingsConnections:settingsDialogAutoRoutingSection.noRulesADelegatedTaskStarts"); },
};
const ROLE_OPTIONS = SELECTABLE_ROUTER_ROLES.map((role) => ({ value: role, label: ROUTER_ROLE_LABELS[role] }));

/** `Frontier · High effort` (plus the provider when it is pinned): what a rule picks. */
function describeRuleTarget(rule: RouteRule) {
  const provider = rule.then.providerId === "any-eligible"
    ? null
    : PROVIDER_SELECTORS.find((entry) => entry.value === rule.then.providerId)?.label ?? rule.then.providerId;
  const target = rule.then.model
    ? toHumanModelName({ model: rule.then.model })
    : rule.then.tier === FOLLOW_LEVEL_TIER
      ? i18n.t("settingsConnections:settingsDialogAutoRoutingSection.followLevel")
      : rule.then.tier
        ? ROUTE_TIER_LABELS[rule.then.tier]
        : i18n.t("settingsConnections:settingsDialogAutoRoutingSection.providerDefault");
  const effort = rule.then.effort
    ? i18n.t("settingsConnections:settingsDialogAutoRoutingSection.effort", { effort: formatEffortLabel(rule.then.effort) })
    : null;
  return [provider, target, effort].filter(Boolean).join(" · ");
}

/** One line for a stored rule that can no longer be edited: what it would have picked. */
function describeLegacyRule(rule: RouteRule) {
  return [describeRuleTarget(rule), rule.reason || null].filter(Boolean).join(" · ");
}

/** `Opus 5.5 · $4 / $20`: the vendor prefix repeats the provider heading. */
function modelLabel(model: string) {
  const price = formatModelPrice(model);
  const name = toHumanModelName({ model }).replace(/^Claude /, "");
  return price ? `${name} · ${price}` : name;
}

const MANAGED_PROVIDERS = ["claude-code", "codex"] as const;

const LEVEL_TIER_OPTIONS = ROUTE_TIERS.map((tier) => ({ value: tier, get label() { return ROUTE_TIER_LABELS[tier]; } }));
const LEVEL_EFFORT_OPTIONS = ROUTE_LEVEL_EFFORTS.map((effort) => ({
  value: effort,
  label: `${effort.slice(0, 1).toUpperCase()}${effort.slice(1)}`,
}));

function levelEffortIndex(effort: RouteLevelEffort) {
  return ROUTE_LEVEL_EFFORTS.indexOf(effort);
}

/**
 * The level with one preference's effort changed. The other two move only as
 * far as needed to keep Cost-saver ≤ Balanced ≤ Quality-first.
 */
function withLevelEffort(level: RouteLevel, stance: Stance, effort: RouteLevelEffort): RouteLevelSetting {
  let [low, high] = level.effortRange;
  let balanced = level.effort;
  const index = levelEffortIndex(effort);
  if (stance === "cost-saver") {
    low = effort;
    if (levelEffortIndex(balanced) < index) balanced = effort;
    if (levelEffortIndex(high) < index) high = effort;
  } else if (stance === "balanced") {
    balanced = effort;
    if (levelEffortIndex(low) > index) low = effort;
    if (levelEffortIndex(high) < index) high = effort;
  } else {
    high = effort;
    if (levelEffortIndex(balanced) > index) balanced = effort;
    if (levelEffortIndex(low) > index) low = effort;
  }
  return { tier: level.tier, effort: balanced, effortRange: [low, high] };
}

function stanceEffort(level: RouteLevel, stance: Stance): RouteLevelEffort {
  return stance === "cost-saver" ? level.effortRange[0] : stance === "balanced" ? level.effort : level.effortRange[1];
}

/** The model tier and the effort each preference runs, for one level. */
function RoutingLevelEditor(args: {
  level: RouteLevel;
  customized: boolean;
  onChange: (setting: RouteLevelSetting | null) => void;
}) {
  const { t } = useTranslation(["settingsConnections"]);
  const { level } = args;
  const levelLabel = ROUTE_COMPLEXITY_LABELS[level.complexity];
  return (
    <div className={sx(styles.levelEditor)} data-testid={`auto-routing-level-editor-${level.complexity}`}>
      <div className={sx(styles.ruleGrid)}>
        <RuleField label={t("settingsConnections:settingsDialogAutoRoutingSection.levelTier")}>
          <RuleSelect
            ariaLabel={`${levelLabel} · ${t("settingsConnections:settingsDialogAutoRoutingSection.levelTier")}`}
            value={level.tier}
            onChange={(tier: RouteTier) =>
              args.onChange({ tier, effort: level.effort, effortRange: level.effortRange })
            }
            options={LEVEL_TIER_OPTIONS}
          />
        </RuleField>
        {STANCES.map((stance) => {
          const label = t("settingsConnections:settingsDialogAutoRoutingSection.stanceEffort", { stance: STANCE_LABELS[stance] });
          return (
            <RuleField key={stance} label={label}>
              <RuleSelect
                ariaLabel={`${levelLabel} · ${label}`}
                value={stanceEffort(level, stance)}
                onChange={(effort: RouteLevelEffort) => args.onChange(withLevelEffort(level, stance, effort))}
                options={LEVEL_EFFORT_OPTIONS}
              />
            </RuleField>
          );
        })}
      </div>
      <div className={sx(styles.levelEditorFooter)}>
        <p className={sx(styles.levelEditorHint)}>
          {t("settingsConnections:settingsDialogAutoRoutingSection.levelEditorHint")}
        </p>
        <Button type="button" variant="quiet" size="sm" disabled={!args.customized} onClick={() => args.onChange(null)}>
          {t("settingsConnections:settingsDialogAutoRoutingSection.resetLevel")}
        </Button>
      </div>
    </div>
  );
}

/**
 * What each level runs on under the current preference and allowed models,
 * per provider. Recomputed from the same resolver the composer uses, so the
 * table is the routing policy rather than a description of it. Each level
 * opens an editor for its model tier and per-preference effort.
 */
export function RoutingLevelsTable(args: {
  profile: AutoRoutingProfile;
  modelsByProvider: Partial<Record<ProviderId, readonly string[]>>;
  exclusiveModelsByProvider?: Partial<Record<ProviderId, readonly string[]>>;
  onLevelChange: (complexity: RouteComplexity, setting: RouteLevelSetting | null) => void;
}) {
  const { t } = useTranslation(["common", "settings", "settingsProviders", "settingsConnections", "providers", "usage", "compare"]);
  const [editing, setEditing] = useState<RouteComplexity | null>(null);
  const previews = useMemo(
    () =>
      MANAGED_PROVIDERS.map((providerId) => ({
        providerId,
        levels: previewRouteLevels({
          profile: args.profile,
          providerId,
          runtimeModels: args.modelsByProvider[providerId],
          exclusiveModels: args.exclusiveModelsByProvider?.[providerId],
        }),
      })),
    [args.modelsByProvider, args.exclusiveModelsByProvider, args.profile],
  );
  const columnCount = previews.length + 2;
  return (
    <table className={sx(styles.levelTable)} data-testid="auto-routing-levels">
      <thead>
        <tr>
          <th scope="col" className={sx(styles.levelHead)}>{t("settingsConnections:settingsDialogAutoRoutingSection.level")}</th>
          {previews.map(({ providerId }) => (
            <th key={providerId} scope="col" className={sx(styles.levelHead)}>
              {getProviderLabel({ providerId })}
            </th>
          ))}
          <th scope="col" className={sx(styles.levelHead, styles.levelActionHead)}>
            <VisuallyHidden>{t("common:actions.edit")}</VisuallyHidden>
          </th>
        </tr>
      </thead>
      <tbody>
        {ROUTE_COMPLEXITIES.map((complexity) => {
          const level = getProfileRouteLevel(args.profile, complexity);
          const customized = isRouteLevelCustomized(args.profile, complexity);
          const open = editing === complexity;
          const levelLabel = ROUTE_COMPLEXITY_LABELS[complexity];
          const editLabel = open
            ? t("settingsConnections:settingsDialogAutoRoutingSection.closeLevel", { level: levelLabel })
            : t("settingsConnections:settingsDialogAutoRoutingSection.editLevel", { level: levelLabel });
          return (
            <Fragment key={complexity}>
              <tr className={sx(styles.levelRow, open && styles.levelRowOpen)}>
                <th scope="row" className={sx(styles.levelName)}>
                  <span className={sx(styles.levelLabelLine)}>
                    <span className={sx(styles.levelLabel)}>{levelLabel}</span>
                    {customized ? (
                      <Badge variant="outline">{t("settingsConnections:settingsDialogAutoRoutingSection.levelCustomized")}</Badge>
                    ) : null}
                  </span>
                  <span className={sx(styles.levelDescription)}>{level.description}</span>
                </th>
                {previews.map(({ providerId, levels }) => {
                  const entry = levels.find((candidate) => candidate.level.complexity === complexity);
                  return (
                    <td key={providerId} className={sx(styles.levelCell)}>
                      {entry?.route ? (
                        <span className={sx(styles.levelRoute)}>{formatResolvedRouteLabel(entry.route)}</span>
                      ) : (
                        <span className={sx(styles.levelMissing)} title={entry?.error ?? undefined}>
                          {i18n.t("settingsConnections:settingsDialogAutoRoutingSection.noAllowedModel")}</span>
                      )}
                    </td>
                  );
                })}
                <td className={sx(styles.levelActionCell)}>
                  <Tooltip content={editLabel}>
                    <Button
                      type="button"
                      variant="quiet"
                      size="sm"
                      aria-label={editLabel}
                      aria-expanded={open}
                      onClick={() => setEditing(open ? null : complexity)}
                    >
                      <Pencil className={sx(styles.icon)} aria-hidden="true" />
                    </Button>
                  </Tooltip>
                </td>
              </tr>
              {open ? (
                <tr className={sx(styles.levelRow)}>
                  <td colSpan={columnCount} className={sx(styles.levelEditorCell)}>
                    <RoutingLevelEditor
                      level={level}
                      customized={customized}
                      onChange={(setting) => args.onLevelChange(complexity, setting)}
                    />
                  </td>
                </tr>
              ) : null}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

function nextRuleId(profile: AutoRoutingProfile, role: RouterRole) {
  const taken = new Set(profile.rules.map((entry) => entry.id));
  let index = 1;
  while (taken.has(`${role}-rule-${index}`)) {
    index += 1;
  }
  return `${role}-rule-${index}`;
}

function RuleField(args: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={sx(styles.ruleField, args.wide && styles.ruleFieldWide)}>
      <span className={sx(styles.ruleFieldLabel)}>{args.label}</span>
      {args.children}
    </label>
  );
}

function RuleSelect<T extends string>(args: {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<{ value: T; label: string }>;
  ariaLabel: string;
}) {
  return (
    <Select value={args.value} onValueChange={(value) => args.onChange(value as T)}>
      <SelectTrigger className={sx(styles.ruleSelectTrigger)} aria-label={args.ariaLabel}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {args.options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function RuleRow(args: {
  rule: RouteRule;
  index: number;
  count: number;
  /** Providers that are set up; a hidden provider the rule already pins stays. */
  providerIds: readonly ProviderId[];
  modelsByProvider: Partial<Record<ProviderId, readonly string[]>>;
  onChange: (rule: RouteRule) => void;
  onMove: (direction: -1 | 1) => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation(I18N_NAMESPACES);
  const { rule } = args;
  const [expanded, setExpanded] = useState(false);
  const role = rule.when.role ?? "primary";
  const providerForModels: ProviderId | null =
    rule.then.providerId === "any-eligible" || rule.then.providerId === "alternate-provider"
      ? null
      : rule.then.providerId;
  const providerIds = keepSavedProviderVisible(args.providerIds, rule.then.providerId);
  const providerOptions = PROVIDER_SELECTORS.filter(
    (entry) =>
      entry.value === "any-eligible" ||
      entry.value === "alternate-provider" ||
      providerIds.includes(entry.value as ProviderId),
  );
  // "Any eligible" offers every provider's models, so each keeps its own
  // section; a model the rule already pins stays listed after its catalog moves.
  const modelProviders = providerForModels ? [providerForModels] : args.providerIds;
  const modelOptions = modelProviders.flatMap((providerId) =>
    modelPickerOptions({
      providerId,
      models: args.modelsByProvider[providerId] ?? [],
      group: providerForModels ? undefined : getProviderLabel({ providerId }),
    }),
  );
  if (rule.then.model && !modelOptions.some((option) => option.value === rule.then.model)) {
    modelOptions.push({ value: rule.then.model, label: modelLabel(rule.then.model), detail: rule.then.model });
  }
  const patchWhen = (when: Partial<RouteRule["when"]>) =>
    args.onChange({ ...rule, when: { ...rule.when, ...when } });
  const patchThen = (then: Partial<RouteRule["then"]>) =>
    args.onChange({ ...rule, then: { ...rule.then, ...then } });

  return (
    <div className={sx(styles.ruleCard, !rule.enabled && styles.ruleCardDisabled)}>
      <div className={sx(styles.ruleHeader)}>
        <div className={sx(styles.ruleHeaderLead)}>
          <Switch
            size={SETTINGS_LIST_SWITCH_SIZE}
            checked={rule.enabled}
            onCheckedChange={(enabled) => args.onChange({ ...rule, enabled })}
            aria-label={t("settingsConnections:settingsDialogAutoRoutingSection.enableRule", { value1: rule.id })}
          />
          <span className={sx(styles.ruleSummary)}>
            <span className={sx(styles.ruleWhen)}>
              {formatRuleConditions(rule)}
            </span>
            <span className={sx(styles.ruleArrow)} aria-hidden="true">→</span>
            <span className={sx(styles.ruleThen)}>{describeRuleTarget(rule)}</span>
          </span>
        </div>
        <div className={sx(styles.ruleActions)}>
          <Tooltip content={expanded ? t("settingsConnections:settingsDialogAutoRoutingSection.closeRule", { value1: rule.id }) : t("settingsConnections:settingsDialogAutoRoutingSection.editRule", { value1: rule.id })}>
            <Button
              type="button"
              variant="quiet"
              size="sm"
              aria-label={expanded ? t("settingsConnections:settingsDialogAutoRoutingSection.closeRule", { value1: rule.id }) : t("settingsConnections:settingsDialogAutoRoutingSection.editRule", { value1: rule.id })}
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
            >
              <Pencil className={sx(styles.icon)} aria-hidden="true" />
            </Button>
          </Tooltip>
          <Tooltip content={t("settingsConnections:settingsDialogAutoRoutingSection.moveRuleUp")}>
            <Button
              type="button"
              variant="quiet"
              size="sm"
              aria-label={t("settingsConnections:settingsDialogAutoRoutingSection.moveRuleUp")}
              disabled={args.index === 0}
              onClick={() => args.onMove(-1)}
            >
              <ArrowUp className={sx(styles.icon)} aria-hidden="true" />
            </Button>
          </Tooltip>
          <Tooltip content={t("settingsConnections:settingsDialogAutoRoutingSection.moveRuleDown")}>
            <Button
              type="button"
              variant="quiet"
              size="sm"
              aria-label={t("settingsConnections:settingsDialogAutoRoutingSection.moveRuleDown")}
              disabled={args.index >= args.count - 1}
              onClick={() => args.onMove(1)}
            >
              <ArrowDown className={sx(styles.icon)} aria-hidden="true" />
            </Button>
          </Tooltip>
          <Tooltip content={t("settingsConnections:settingsDialogAutoRoutingSection.deleteRule")}>
            <Button
              type="button"
              variant="quiet"
              size="sm"
              aria-label={t("settingsConnections:settingsDialogAutoRoutingSection.deleteRule")}
              onClick={args.onDelete}
            >
              <Trash2 className={sx(styles.icon)} aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
      </div>
      {expanded ? (
        <div className={sx(styles.ruleGrid)}>
          <RuleField label={t("settingsConnections:settingsDialogAutoRoutingSection.role")}>
            <RuleSelect
              ariaLabel={t("settingsConnections:settingsDialogAutoRoutingSection.ruleRole")}
              value={role}
              onChange={(value) => patchWhen({ role: value })}
              options={ROLE_OPTIONS}
            />
          </RuleField>
          <RuleField label={t("settingsConnections:settingsDialogAutoRoutingSection.taskClass")}>
            <RuleSelect
              ariaLabel={t("settingsConnections:settingsDialogAutoRoutingSection.taskClassCondition")}
              value={rule.when.taskClass ?? ANY_VALUE}
              onChange={(value) =>
                patchWhen({ taskClass: value === ANY_VALUE ? undefined : (value as TaskClass) })
              }
              options={[
                { value: ANY_VALUE, label: t("settingsConnections:settingsDialogAutoRoutingSection.any") },
                ...TASK_CLASSES.map((entry) => ({
                  value: entry,
                  label: TASK_CLASS_LABELS[entry],
                })),
              ]}
            />
          </RuleField>
          <RuleField label={t("settingsConnections:settingsDialogAutoRoutingSection.skillCommaSeparated")}>
            <DraftInput
              xstyle={styles.ruleInput}
              placeholder={/* i18n-ignore: skill command identifiers */ "ship, review"}
              value={(rule.when.skill ?? []).join(", ")}
              onCommit={(value) => {
                const skill = value
                  .split(",")
                  .map((entry) => entry.trim().replace(/^[/$]/, "").toLowerCase())
                  .filter(Boolean);
                patchWhen({ skill: skill.length > 0 ? skill : undefined });
              }}
            />
          </RuleField>
          <RuleField label={t("settingsConnections:settingsDialogAutoRoutingSection.level")}>
            <RuleSelect
              ariaLabel={t("settingsConnections:settingsDialogAutoRoutingSection.levelCondition")}
              value={rule.when.complexity ?? ANY_VALUE}
              onChange={(value) =>
                patchWhen({
                  complexity: value === ANY_VALUE ? undefined : (value as RouteComplexity),
                })
              }
              options={[
                { value: ANY_VALUE, label: t("settingsConnections:settingsDialogAutoRoutingSection.any") },
                ...ROUTE_COMPLEXITIES.map((entry) => ({
                  value: entry,
                  label: ROUTE_COMPLEXITY_LABELS[entry],
                })),
              ]}
            />
          </RuleField>
          <RuleField label={t("settingsConnections:settingsDialogAutoRoutingSection.sensitive")}>
            <RuleSelect
              ariaLabel={t("settingsConnections:settingsDialogAutoRoutingSection.sensitiveCondition")}
              value={
                rule.when.sensitive === undefined ? ANY_VALUE : rule.when.sensitive ? "yes" : "no"
              }
              onChange={(value) =>
                patchWhen({ sensitive: value === ANY_VALUE ? undefined : value === "yes" })
              }
              options={[
                { value: ANY_VALUE, label: t("settingsConnections:settingsDialogAutoRoutingSection.any") },
                { value: "yes", label: t("settingsConnections:settingsDialogAutoRoutingSection.onlySensitive") },
                { value: "no", label: t("settingsConnections:settingsDialogAutoRoutingSection.onlyNonSensitive") },
              ]}
            />
          </RuleField>
          <RuleField label={t("settingsConnections:settingsDialogAutoRoutingSection.usageAtLeast")}>
            <DraftInput
              xstyle={styles.ruleInput}
              inputMode="numeric"
              placeholder="—"
              value={
                rule.when.budgetUsedAtLeast === undefined ? "" : String(rule.when.budgetUsedAtLeast)
              }
              onCommit={(value) => {
                const parsed = Number.parseInt(value, 10);
                patchWhen({
                  budgetUsedAtLeast: Number.isFinite(parsed)
                    ? Math.min(100, Math.max(0, parsed))
                    : undefined,
                });
              }}
            />
          </RuleField>
          <RuleField label={t("settingsProviders:mcpConfigEditor.editor.provider")}>
            <RuleSelect
              ariaLabel={t("settingsConnections:settingsDialogAutoRoutingSection.targetProvider")}
              value={rule.then.providerId}
              onChange={(value) => patchThen({ providerId: value, model: undefined })}
              options={providerOptions}
            />
          </RuleField>
          <RuleField label={t("settingsConnections:settingsDialogAutoRoutingSection.tier")}>
            <RuleSelect
              ariaLabel={t("settingsConnections:settingsDialogAutoRoutingSection.targetTier")}
              value={rule.then.tier ?? DEFAULT_VALUE}
              onChange={(value) =>
                patchThen({ tier: value === DEFAULT_VALUE ? undefined : (value as RouteRuleTier) })
              }
              options={[
                { value: DEFAULT_VALUE, label: rule.then.model ? t("settingsConnections:settingsDialogAutoRoutingSection.fromModel") : t("settingsConnections:settingsDialogAutoRoutingSection.providerDefault") },
                { value: FOLLOW_LEVEL_TIER, label: t("settingsConnections:settingsDialogAutoRoutingSection.followLevel") },
                ...ROUTE_TIERS.map((entry) => ({
                  value: entry,
                  label: ROUTE_TIER_LABELS[entry],
                })),
              ]}
            />
          </RuleField>
          <RuleField label={t("settingsProviders:auxiliaryInference.model.title")}>
            <SearchablePicker
              aria-label={t("settingsConnections:settingsDialogAutoRoutingSection.targetModel")}
              value={rule.then.model ?? DEFAULT_VALUE}
              placeholder={t("settingsConnections:settingsDialogAutoRoutingSection.pickByTier")}
              onSelect={(value) =>
                patchThen({ model: value === DEFAULT_VALUE ? undefined : value })
              }
              options={[{ value: DEFAULT_VALUE, label: t("settingsConnections:settingsDialogAutoRoutingSection.pickByTier") }, ...modelOptions]}
              searchPlaceholder={t("settings:macroEditor.searchModels")}
              emptyText={t("settings:macroEditor.noModelsMatch")}
              triggerXstyle={styles.ruleSelectTrigger}
            />
          </RuleField>
          <RuleField label={t("settingsProviders:providersSection.claudeRuntime.effort.title")}>
            <RuleSelect
              ariaLabel={t("settingsConnections:settingsDialogAutoRoutingSection.targetEffort")}
              value={rule.then.effort ?? DEFAULT_VALUE}
              onChange={(value) =>
                patchThen({ effort: value === DEFAULT_VALUE ? undefined : value })
              }
              options={[
                { value: DEFAULT_VALUE, label: t("settingsConnections:settingsDialogAutoRoutingSection.modelDefault") },
                ...EFFORT_VALUES.map((entry) => ({
                  value: entry,
                  label: `${entry.slice(0, 1).toUpperCase()}${entry.slice(1)}`,
                })),
              ]}
            />
          </RuleField>
          <RuleField label={t("settingsConnections:settingsDialogAutoRoutingSection.reasonShownToTheUser")} wide>
            <DraftInput
              xstyle={styles.ruleInput}
              placeholder={t("settingsConnections:settingsDialogAutoRoutingSection.whyThisRouteIsTheRight")}
              value={rule.reason}
              onCommit={(value) => args.onChange({ ...rule, reason: value.trim().slice(0, 240) })}
            />
          </RuleField>
          <p className={sx(styles.ruleIdNote)}>{t("settingsConnections:messages.ruleIdentifier", { ruleId: rule.id })}</p>
        </div>
      ) : null}
    </div>
  );
}

/** A stored rule for a role nothing routes any more: shown as saved, removable, not editable. */
function LegacyRuleRow(args: { rule: RouteRule; onDelete: () => void }) {
  const { t } = useTranslation(["common", "settings", "settingsProviders", "settingsConnections", "providers", "usage", "compare"]);
  return (
    <div className={sx(styles.ruleCard, styles.ruleCardDisabled)}>
      <div className={sx(styles.ruleHeader)}>
        <div className={sx(styles.ruleHeaderLead)}>
          <span className={sx(styles.ruleId)} title={args.rule.id}>
            {args.rule.id}
          </span>
        </div>
        <div className={sx(styles.ruleActions)}>
          <Tooltip content={t("settingsConnections:settingsDialogAutoRoutingSection.deleteRule")}>
            <Button type="button" variant="quiet" size="sm" aria-label={t("settingsConnections:settingsDialogAutoRoutingSection.deleteRuleVariant72daa72f", { value1: args.rule.id })} onClick={args.onDelete}>
              <Trash2 className={sx(styles.icon)} aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
      </div>
      <p className={sx(styles.legacyRuleSummary)}>{describeLegacyRule(args.rule)}</p>
    </div>
  );
}

/**
 * Settings → Auto (Model Router).
 *
 * The profile is a user-owned table: the starters are read-only seeds and the
 * first edit clones one into `custom`. Every write goes through
 * `updateSettings`, which validates the profile and mirrors its stance and
 * chip lists onto the v1 flags for anything still reading them.
 */
export function SettingsAutoRoutingSection(props: {
  /** Dev previews feed the usage wizard fixture prompts instead of history. */
  wizardSamples?: UsageSample[];
} = {}) {
  const { t } = useTranslation(I18N_NAMESPACES);
  const autoRoutingEnabled = useAppStore((state) => state.settings.autoRoutingEnabled);
  const profile = useAppStore((state) => state.settings.autoRoutingProfile);
  const codexBinaryPath = useAppStore((state) => state.settings.codexBinaryPath);
  const cursorBinaryPath = useAppStore((state) => state.settings.cursorBinaryPath);
  const kiroBinaryPath = useAppStore((state) => state.settings.kiroBinaryPath);
  const opencodeBinaryPath = useAppStore((state) => state.settings.opencodeBinaryPath);
  const providerAvailability = useAppStore((state) => state.providerAvailability);
  const visibleProviderIds = useSettingsVisibleProviderIds();
  const rateLimitsSnapshot = useAppStore((state) => state.rateLimitsSnapshot);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const catalogOptions = useMemo(() => ({ codexBinaryPath, cursorBinaryPath, kiroBinaryPath, opencodeBinaryPath }), [codexBinaryPath, cursorBinaryPath, kiroBinaryPath, opencodeBinaryPath]);
  const { catalogs } = useProviderModelCatalogs({ enabled: true, runtimeOptions: catalogOptions });
  const codexModelCatalog = catalogs.codex;
  const profiles = useProviderAccounts((state) => state.profiles);
  const claudeAccountProfileId = useAppStore((state) => state.settings.claudeAccountProfileId);
  const codexAccountProfileId = useAppStore((state) => state.settings.codexAccountProfileId);
  const exclusiveModelsByProvider = useMemo(() => exclusiveGatewayModels(profiles, { claudeAccountProfileId, codexAccountProfileId }), [profiles, claudeAccountProfileId, codexAccountProfileId]);

  const modelsByProvider = useMemo<Partial<Record<ProviderId, readonly string[]>>>(
    () => ({
      "claude-code": catalogs["claude-code"].models,
      codex:
        codexModelCatalog.models.length > 0
          ? codexModelCatalog.models
          : getSdkModelOptions({ providerId: "codex" }),
      cursor: catalogs.cursor.models,
      kiro: catalogs.kiro.models,
      opencode: catalogs.opencode.models,
    }),
    [catalogs["claude-code"].models, codexModelCatalog.models, catalogs.cursor.models, catalogs.kiro.models, catalogs.opencode.models],
  );

  const commit = (next: AutoRoutingProfile) =>
    updateSettings({ patch: { autoRoutingProfile: next } });
  const edit = (mutate: (draft: AutoRoutingProfile) => AutoRoutingProfile) =>
    commit(mutate(isStarterProfileId(profile.id) ? cloneProfileAsCustom(profile) : profile));

  const roleGroups = useMemo(() => buildRoleTableGroups(profile.rules), [profile.rules]);

  const [confirmingRulesReset, setConfirmingRulesReset] = useState(false);
  const [testPrompt, setTestPrompt] = useState("");
  const [testRole, setTestRole] = useState<RouterRole>("primary");
  const [testProvider, setTestProvider] = useState<ProviderId>("claude-code");
  const dryRun = useMemo(() => {
    if (!testPrompt.trim()) {
      return null;
    }
    const { signals } = computeRouterSignals({
      prompt: testPrompt,
      fileContextCount: 0,
      history: [],
      currentProviderId: testProvider,
      profile,
      rateLimitsSnapshot,
      providerAvailability,
      exclusiveModelsByProvider,
    });
    try {
      const route = resolveRoute({ profile, role: testRole, signals, exclusiveModelsByProvider });
      return { route, signals, summary: summarizeRouterSignals(signals), error: null };
    } catch (error) {
      return { route: null, signals, summary: summarizeRouterSignals(signals),
        error: error instanceof Error ? error.message : i18n.t("settingsConnections:settingsDialogAutoRoutingSection.noEligibleRouteIsAvailable") };
    }
  }, [profile, providerAvailability, rateLimitsSnapshot, testPrompt, testProvider, testRole, exclusiveModelsByProvider]);


  return (
    <SectionStack>
      <SettingsCard
        id={AUTO_ROUTING_SETTING_FIELD_ID}
        tabIndex={-1}
        title={t("settings:sections.autoRouting.label")}
        description={t("settingsConnections:settingsDialogAutoRoutingSection.autoReadsEachRequestRatesHow")}
      >
        <SwitchField
          title={t("settings:sections.fields.autoRoutingEnabled.title")}
          description={t("settingsConnections:settingsDialogAutoRoutingSection.offHidesTheComposerSAuto")}
          checked={autoRoutingEnabled}
          onCheckedChange={(checked) => updateSettings({ patch: { autoRoutingEnabled: checked } })}
        />
        {autoRoutingEnabled ? null : (
          <p role="status" className={sx(accountStyles.attention)}>
            {t("settingsConnections:settingsDialogAutoRoutingSection.autoOffNotice")}
          </p>
        )}
        <LabeledField layout="stacked"
          title={t("settingsConnections:settingsDialogAutoRoutingSection.preference")}
          description={t("settingsConnections:settingsDialogAutoRoutingSection.setsTheEffortInsideEachLevel")}
        >
          <ChoiceButtons
            columns={3}
            value={profile.stance}
            onChange={(stance: Stance) => commit(withStance(profile, stance))}
            options={STANCES.map((stance) => ({
              value: stance,
              label: STANCE_LABELS[stance],
            }))}
          />
          <p className={sx(styles.stanceNote)}>{STANCE_DESCRIPTIONS[profile.stance]}</p>
        </LabeledField>
      </SettingsCard>
      <SettingsCard id={ROUTING_DECISION_SETTING_FIELD_ID} title={t("settingsProviders:routingDecision.title")} description={t("settingsProviders:routingDecision.description")}>
        <SwitchField
          title={t("settingsConnections:settingsDialogAutoRoutingSection.modelClassification")}
          description={t("settingsConnections:settingsDialogAutoRoutingSection.theUtilityModelRatesIntentLevel")}
          checked={profile.signals.classifier}
          onCheckedChange={(classifier) =>
            edit((draft) => ({ ...draft, signals: { ...draft.signals, classifier } }))
          }
        />
        <GlobalRoutingDecisionField />
      </SettingsCard>
      <SettingsCard
        title={t("settingsConnections:settingsDialogAutoRoutingSection.routingLevels")}
        description={t("settingsConnections:settingsDialogAutoRoutingSection.mostWorkIsStandardExpertAnd")}
      >
        <RoutingLevelsTable
          profile={profile}
          modelsByProvider={modelsByProvider}
          exclusiveModelsByProvider={exclusiveModelsByProvider}
          onLevelChange={(complexity, setting) => edit((draft) => withRouteLevel(draft, complexity, setting))}
        />
      </SettingsCard>
      <SettingsCard
        title={t("settingsConnections:settingsDialogAutoRoutingSection.allowedModels")}
        description={t("settingsConnections:settingsDialogAutoRoutingSection.modelsAutoMayPickDefaultAllows")}
      >
        <div className={sx(styles.chipGroup)}>
          {MANAGED_PROVIDERS.map((providerId) => {
            const selected = profile.eligibleModelsByProvider[providerId] ?? [];
            return (
              <LabeledField layout="stacked"
                key={providerId}
                title={getProviderLabel({ providerId })}
              >
                <ToggleChipGroup
                  allLabel={t("settingsConnections:settingsDialogAutoRoutingSection.allModelsDefault")}
                  onSelectAll={() =>
                    edit((draft) => {
                      const { [providerId]: _dropped, ...rest } = draft.eligibleModelsByProvider;
                      return { ...draft, eligibleModelsByProvider: rest };
                    })
                  }
                  selected={selected}
                  onToggle={(model) =>
                    edit((draft) => ({
                      ...draft,
                      eligibleModelsByProvider: {
                        ...draft.eligibleModelsByProvider,
                        [providerId]: selected.includes(model)
                          ? selected.filter((entry) => entry !== model)
                          : [...selected, model],
                      },
                    }))
                  }
                  options={(modelsByProvider[providerId] ?? []).map((model) => ({
                    value: model,
                    label: modelLabel(model),
                    ...(AUTO_ROUTING_OPT_IN_MODELS.has(model)
                      ? { description: i18n.t("settingsConnections:settingsDialogAutoRoutingSection.notInDefaultSelectItTo") }
                      : {}),
                  }))}
                />
              </LabeledField>
            );
          })}
        </div>
      </SettingsCard>

      <SettingsAdvancedDisclosure
        title={t("settingsConnections:settingsDialogAutoRoutingSection.advancedSettings")}
      >
            <SectionStack>
      <SettingsAutoRoutingWizard samplesOverride={props.wizardSamples} />

      <SettingsCard title={t("settingsConnections:settingsDialogAutoRoutingSection.routingSignals")} description={t("settingsConnections:settingsDialogAutoRoutingSection.whatAutoMayReadBeforeIt")}>
        <div className={sx(styles.signalsList)}>
          <SwitchField
            title={t("settingsConnections:settingsDialogAutoRoutingSection.safetyEscalation")}
            description={t("settingsConnections:settingsDialogAutoRoutingSection.changesToAuthSecretsPaymentsOr")}
            checked={profile.signals.safetyEscalation}
            onCheckedChange={(safetyEscalation) =>
              edit((draft) => ({ ...draft, signals: { ...draft.signals, safetyEscalation } }))
            }
          />
          <SwitchField
            title={t("settingsConnections:settingsDialogAutoRoutingSection.skillRouting")}
            description={t("settingsConnections:settingsDialogAutoRoutingSection.aPromptThatStartsWithA")}
            checked={profile.signals.skillRouting}
            onCheckedChange={(skillRouting) =>
              edit((draft) => ({ ...draft, signals: { ...draft.signals, skillRouting } }))
            }
          />
        </div>
      </SettingsCard>

      <SettingsCard title={t("settingsConnections:settingsDialogAutoRoutingSection.usageBudget")} description={t("settingsConnections:settingsDialogAutoRoutingSection.readsTheTightestAccountUsageWindow")}>
        <SwitchField
          title={t("settingsConnections:settingsDialogAutoRoutingSection.budgetGuard")}
          description={t("settingsConnections:settingsDialogAutoRoutingSection.lowerEffortThenTheModelAs")}
          checked={profile.signals.budgetGuard}
          onCheckedChange={(budgetGuard) =>
            edit((draft) => ({ ...draft, signals: { ...draft.signals, budgetGuard } }))
          }
        />
        <div className={sx(styles.thresholdRow)}>
          <label className={sx(styles.thresholdField)}>
            <span className={sx(styles.thresholdLabel)}>{t("settingsConnections:settingsDialogAutoRoutingSection.saveFromUsed")}</span>
            <DraftInput
              xstyle={styles.thresholdInput}
              inputMode="numeric"
              disabled={!profile.signals.budgetGuard}
              aria-label={t("settingsConnections:settingsDialogAutoRoutingSection.stepDownThresholdPercent")}
              value={String(profile.budgetGuard.stepDownAt)}
              onCommit={(value) => {
                const parsed = Number.parseInt(value, 10);
                if (!Number.isFinite(parsed)) return;
                edit((draft) => ({
                  ...draft,
                  budgetGuard: { ...draft.budgetGuard, stepDownAt: parsed },
                }));
              }}
            />
            <span className={sx(styles.thresholdHint)}>{t("settingsConnections:settingsDialogAutoRoutingSection.oneEffortStepLowerOrOne")}</span>
          </label>
          <label className={sx(styles.thresholdField)}>
            <span className={sx(styles.thresholdLabel)}>{t("settingsConnections:settingsDialogAutoRoutingSection.cheapestFromUsed")}</span>
            <DraftInput
              xstyle={styles.thresholdInput}
              inputMode="numeric"
              disabled={!profile.signals.budgetGuard}
              aria-label={t("settingsConnections:settingsDialogAutoRoutingSection.cheapestThresholdPercent")}
              value={String(profile.budgetGuard.cheapestAt)}
              onCommit={(value) => {
                const parsed = Number.parseInt(value, 10);
                if (!Number.isFinite(parsed)) return;
                edit((draft) => ({
                  ...draft,
                  budgetGuard: { ...draft.budgetGuard, cheapestAt: parsed },
                }));
              }}
            />
            <span className={sx(styles.thresholdHint)}>{t("settingsConnections:settingsDialogAutoRoutingSection.theLeastExpensiveModelTheLevel")}</span>
          </label>
        </div>
      </SettingsCard>

      <SettingsProviderStrengths profile={profile} edit={edit} />

      <SettingsCard
        title={t("settingsConnections:settingsDialogAutoRoutingSection.rules")}
        description={t("settingsConnections:settingsDialogAutoRoutingSection.theLevelsAboveAreTheseRules")}
        titleAccessory={
          <Button type="button" variant="quiet" size="sm"
            onClick={() => setConfirmingRulesReset(true)}>
            {t("settingsConnections:settingsDialogAutoRoutingSection.resetToDefaults")}</Button>
        }
      >
        {roleGroups.map(({ role, legacy, rules }) => {
          const deleteRule = (index: number) =>
            edit((draft) => ({
              ...draft,
              rules: draft.rules.filter((_, entryIndex) => entryIndex !== index),
            }));
          return (
            <div key={role} className={sx(styles.roleGroup)}>
              <div className={sx(styles.roleHeader)}>
                <div>
                  <p className={sx(styles.roleTitle)}>{ROUTER_ROLE_LABELS[role]}</p>
                  <p className={sx(styles.roleHint)}>{ROLE_HINTS[role]}</p>
                </div>
                {legacy ? null : (
                  <Button
                    type="button"
                    variant="quiet"
                    size="sm"
                    onClick={() =>
                      edit((draft) => ({
                        ...draft,
                        rules: [
                          ...draft.rules,
                          {
                            id: nextRuleId(draft, role),
                            when: { role },
                            then: { providerId: "any-eligible", tier: FOLLOW_LEVEL_TIER },
                            reason: "",
                            enabled: true,
                          },
                        ],
                      }))
                    }
                  >
                    <Plus className={sx(styles.icon)} aria-hidden="true" />
                    {i18n.t("settingsConnections:settingsDialogAutoRoutingSection.addRule")}</Button>
                )}
              </div>
              {legacy ? (
                rules.map(({ rule, index }) => (
                  <LegacyRuleRow key={rule.id} rule={rule} onDelete={() => deleteRule(index)} />
                ))
              ) : rules.length === 0 ? (
                <p className={sx(styles.emptyRules)}>
                  {EMPTY_ROLE_HINTS[role as keyof typeof EMPTY_ROLE_HINTS]}
                </p>
              ) : (
                rules.map(({ rule, index }, position) => (
                  <RuleRow
                    key={rule.id}
                    rule={rule}
                    index={position}
                    count={rules.length}
                    providerIds={visibleProviderIds}
                    modelsByProvider={modelsByProvider}
                    onChange={(next) =>
                      edit((draft) => ({
                        ...draft,
                        rules: draft.rules.map((entry, entryIndex) =>
                          entryIndex === index ? next : entry,
                        ),
                      }))
                    }
                    onMove={(direction) => {
                      const neighbour = rules[position + direction];
                      if (!neighbour) return;
                      edit((draft) => {
                        const nextRules = [...draft.rules];
                        const current = nextRules[index];
                        const other = nextRules[neighbour.index];
                        if (!current || !other) return draft;
                        nextRules[index] = other;
                        nextRules[neighbour.index] = current;
                        return { ...draft, rules: nextRules };
                      });
                    }}
                    onDelete={() => deleteRule(index)}
                  />
                ))
              )}
            </div>
          );
        })}
      </SettingsCard>

      <SettingsCard
        title={t("settingsConnections:settingsDialogAutoRoutingSection.rulePreview")}
        description={t("settingsConnections:settingsDialogAutoRoutingSection.previewTheLocalRulesWithHeuristic")}
        titleAccessory={<Sparkles className={sx(styles.icon)} aria-hidden="true" />}
      >
        <PromptTextarea controlOnly
          aria-label={t("settingsConnections:settingsDialogAutoRoutingSection.dryRunPrompt")}
          className={sx(styles.testerTextarea)}
          placeholder={t("settingsConnections:settingsDialogAutoRoutingSection.eGPlanTheMigrationOf")}
          value={testPrompt}
          onChange={(event) => setTestPrompt(event.target.value)}
        />
        <div className={sx(styles.testerControls)}>
          <RuleField label={t("settingsConnections:settingsDialogAutoRoutingSection.role")}>
            <RuleSelect
              ariaLabel={t("settingsConnections:settingsDialogAutoRoutingSection.dryRunRole")}
              value={testRole}
              onChange={setTestRole}
              options={ROLE_OPTIONS}
            />
          </RuleField>
          <RuleField label={t("settingsConnections:settingsDialogAutoRoutingSection.taskCurrentlyOn")}>
            <RuleSelect
              ariaLabel={t("settingsConnections:settingsDialogAutoRoutingSection.dryRunCurrentProvider")}
              value={testProvider}
              onChange={setTestProvider}
              options={keepSavedProviderVisible(visibleProviderIds, testProvider).map((providerId) => ({
                value: providerId,
                label: getProviderLabel({ providerId }),
              }))}
            />
          </RuleField>
        </div>
        {dryRun?.error ? <p role="status">{dryRun.error}</p> : null}
        {dryRun?.route ? (
          <dl className={sx(styles.testerResult)}>
            <dt className={sx(styles.testerKey)}>{t("settingsConnections:routeTrace.route")}</dt>
            <dd className={sx(styles.testerRoute)}>
              {getProviderLabel({ providerId: dryRun.route.providerId })} ·{" "}
              {formatResolvedRouteLabel(dryRun.route)}
              {" · "}
              {formatModelPrice(dryRun.route.model) ?? ROUTE_TIER_LABELS[dryRun.route.tier]}
            </dd>
            <dt className={sx(styles.testerKey)}>{t("settingsConnections:routeTrace.rule")}</dt>
            <dd className={sx(styles.testerValue)}>{dryRun.route.ruleId ?? t("settingsConnections:settingsDialogAutoRoutingSection.fallbackNoRuleMatched")}</dd>
            <dt className={sx(styles.testerKey)}>{t("settingsConnections:settingsDialogAutoRoutingSection.reason")}</dt>
            <dd className={sx(styles.testerValue)}>{dryRun.route.reason}</dd>
            <dt className={sx(styles.testerKey)}>{t("settingsConnections:routeTrace.signals")}</dt>
            <dd className={sx(styles.testerValue)}>
              {formatAutoRoutingSignalSummary(dryRun.summary)}
            </dd>
            <dt className={sx(styles.testerKey)}>{t("settingsConnections:settingsDialogAutoRoutingSection.eligible")}</dt>
            <dd className={sx(styles.testerValue)}>
              {listEligibleRouteModels({ profile, providerId: dryRun.route.providerId, exclusiveModels: exclusiveModelsByProvider[dryRun.route.providerId] })
                .map((model) => toHumanModelName({ model }))
                .join(", ")}
            </dd>
          </dl>
        ) : null}
        {dryRun?.route ? (
          <RouteFlow
            profile={profile}
            signals={dryRun.signals}
            route={dryRun.route}
            summary={dryRun.summary}
            prompt={testPrompt}
            role={testRole}
            exclusiveModelsByProvider={exclusiveModelsByProvider}
            compact
            data-testid="auto-routing-dry-run-flow"
          />
        ) : null}
      </SettingsCard>
            </SectionStack>
      </SettingsAdvancedDisclosure>
      <ConfirmDialog tone="danger"
        open={confirmingRulesReset}
        title={t("settingsConnections:settingsDialogAutoRoutingSection.resetRulesTitle")}
        description={t("settingsConnections:settingsDialogAutoRoutingSection.resetRulesDescription")}
        confirmLabel={t("settingsConnections:settingsDialogAutoRoutingSection.resetToDefaults")}
        onConfirm={() => {
          edit((draft) => ({ ...draft, rules: buildStarterRules() }));
          setConfirmingRulesReset(false);
        }}
        onCancel={() => setConfirmingRulesReset(false)}
      />
    </SectionStack>
  );
}
