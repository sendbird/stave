import { getAgentDisplayName } from "@/lib/agents/display";
import { i18n, useTranslation } from "@/i18n";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { AlertCircle, Bot, ChevronDown, Pin, RefreshCcw, Search, Sparkles, Zap } from "lucide-react";
import { describeModelPinScope, resolveModelPinScope } from "@/lib/providers/model-pin-scope";
import {
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Button,
  Input,
  Loader,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tabs,
  TabsContent,
} from "@/components/ui";
import {
  getProviderLabel,
  listProviderIds,
} from "@/lib/providers/model-catalog";
import type { ModelVisibility } from "@/lib/providers/model-visibility";
import type { ProviderId } from "@/lib/providers/provider.types";
import { readClaudeContext1MPreference } from "@/lib/providers/model-runtime-preferences";
import { useAppStore } from "@/store/app.store";
import { sx } from "@/components/aui/utils/stylex";
import { modelEffortSelectorStyles as styles } from "./model-effort-selector.styles";
import { AgentAvatar } from "@/components/agents/AgentAvatar";
import type { AgentConfig } from "@/lib/agents/schema";
import type { AgentModelRoute } from "@/lib/agents/selector-choice";
import { SelectionRail } from "@/components/system/SelectionRail";
import { AgentRouteRow } from "./agent-route-row";
import { AutoRoutingProfileList } from "./auto-routing-profile-list";
import { CursorModelConfigList } from "./cursor-model-config-list";
import { ModelPrice } from "./model-picker-options";
import { ModelEffortGrid } from "./model-effort-grid";
import { ModelGroupEditButton, ModelPickerAccountFooter } from "./model-picker-account-actions";
import { isModelSelectorOpenRequestReady, type ModelSelectorOpenRequest } from "./model-selector-open-request";
import { ModelIcon } from "./model-icon";
import {
  persistModelPickerPreferences,
  resolveSelectedModelEffort,
} from "./model-effort-step";
import {
  readCursorComposerSettings,
  resolveCursorComposerControls,
} from "./cursor-model-runtime";
import {
  collapseClaudeContextOptions,
  groupModelSections,
  getClaudeContextBaseLabel,
  getClaudeContextBaseModel,
  getCursorModelPresentation,
  getCursorModelBaseId,
  groupCursorModelOptions,
  isClaudeContext1MModel,
  listDefaultModelOptions,
  listModelEfforts,
  pickerShowsAutoTab,
  planPickerRail,
  resolveClaudeContextOption,
  supportsClaudeContextToggle,
  usesCursorParameterizedPicker,
  type ModelEffortValue,
} from "./model-effort-selector.utils";
import {
  shouldOpenModelSelector,
  type ModelSelectorOption,
} from "./model-selector.utils";

/**
 * Auto is a rail tab, not a provider. It sits last, below every provider, and
 * owns its own panel: the router picks the provider itself, so it has no model
 * list to show and nothing to search.
 */
const AUTO_TAB = "auto" as const;
/**
 * The agents a task can run as. Last on the rail, under the Models group: a
 * model answers "which model", an agent answers "who", and picking one is
 * Agent mode. Its body comes from the caller (`agents.renderPanel`).
 */
const AGENTS_TAB = "agents" as const;
type RailValue = ProviderId | typeof AUTO_TAB | typeof AGENTS_TAB;

/** Which of the two popovers is open: the model and agent selector, or the agent's pin picker. */
type PanelMode = "selector" | "pin";

type ModelSelection = {
  selection: ModelSelectorOption;
  effort?: ModelEffortValue;
  fastMode?: boolean;
};

/**
 * What the picker needs to offer agents: the Agents section, the trigger's
 * two segments and the pin. Without it the picker lists models only.
 */
export interface ModelPickerAgents {
  /** The agent the task runs as now; null for a Chat task, where the picked model runs it. */
  active: Pick<AgentConfig, "id" | "name" | "appearance"> | null;
  /** How the agent's turns pick their model; null in Chat. */
  route: AgentModelRoute | null;
  /** The agent declares a model of its own, which "Back to Auto" returns to. */
  fixedModel: boolean;
  /** Stave Auto is on, so the agent can route by itself and a pin can be lifted. */
  autoAvailable: boolean;
  count: number;
  /**
   * The Agents list. `tab` is the Agents section, `matches` the agents that
   * match a model search; `close` closes the picker after a choice.
   */
  renderPanel: (args: { variant: "tab" | "matches"; query: string; close: () => void }) => ReactNode;
  /** A model in the pin picker: it binds the agent's turns and leaves the agent assigned. */
  onPin: (args: ModelSelection) => void;
  /** "Back to Auto": lifts the pin. */
  onUnpin: () => void;
}

export interface ModelSelectorCatalogState {
  status: "idle" | "loading" | "ready" | "error";
  detail?: string;
  isDynamic?: boolean;
}

interface ModelEffortSelectorProps {
  value: ModelSelectorOption;
  options: readonly ModelSelectorOption[];
  effortValue?: ModelEffortValue;
  effortLabel?: string;
  fastMode?: boolean;
  showFastMode?: boolean;
  disabled?: boolean;
  openToken?: string | number;
  /** A rising value opens the selector on its Agents section. */
  openAgentsToken?: number;
  catalogs?: Partial<Record<ProviderId, ModelSelectorCatalogState>>;
  /**
   * Settings overrides for which catalog models this selector lists by default.
   * Everything stays reachable through search and "Show all models".
   */
  modelVisibility?: ModelVisibility;
  onRefreshCatalogs?: () => void;
  /** Offer agents on the rail, and split the trigger in two while an agent runs the task. */
  agents?: ModelPickerAgents;
  /**
   * The composer's picker: a foot with account fixes and the way into
   * Settings > Accounts, and "Edit models" on an API connection's group.
   */
  accountActions?: boolean;
  /**
   * The provider tab (and model group) an `openToken` request opens on. Kept
   * while the selector is open until that provider has models, so a provider
   * whose availability comes back late still gets its tab.
   */
  openRequest?: ModelSelectorOpenRequest;
  onFastModeChange?: (enabled: boolean) => void;
  onSelect: (args: {
    selection: ModelSelectorOption;
    effort?: ModelEffortValue;
    fastMode?: boolean;
  }) => void;
}

function ModelOnlyList(args: {
  providerId: ProviderId;
  options: readonly ModelSelectorOption[];
  selectedModelKey?: string;
  disabled?: boolean;
  onChoose: (option: ModelSelectorOption) => void;
}) {
  useTranslation();
  const optionRefs = useRef(new Map<string, HTMLElement>());
  const selectedIndex = args.options.findIndex(
    (option) => option.key === args.selectedModelKey,
  );
  const enabledIndices = args.options.flatMap((option, index) =>
    option.available ? [index] : [],
  );
  const tabStopIndex = enabledIndices.includes(selectedIndex)
    ? selectedIndex
    : enabledIndices[0];

  const moveFocus = (
    event: KeyboardEvent<HTMLButtonElement>,
    optionIndex: number,
  ) => {
    if (
      !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key) ||
      enabledIndices.length === 0
    ) {
      return;
    }
    event.preventDefault();
    const nextEnabledIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? enabledIndices.length - 1
          : (enabledIndices.indexOf(optionIndex) +
              (event.key === "ArrowDown" ? 1 : -1) +
              enabledIndices.length) %
            enabledIndices.length;
    const nextIndex = enabledIndices[nextEnabledIndex];
    if (nextIndex === undefined) return;
    optionRefs.current.get(args.options[nextIndex]?.key ?? "")?.focus();
  };

  if (args.options.length === 0) {
    return null;
  }

  return (
    <div
      role="listbox"
      aria-label={i18n.t("composer:modelEffortSelector.ariaLabel", { value1: getProviderLabel({ providerId: args.providerId }) })}
      className={sx(styles.modelList)}
    >
      {args.options.map((option, optionIndex) => {
        const selected = option.key === args.selectedModelKey;
        const presentation = getCursorModelPresentation(option);
        return (
          <AuiButton
            layout="host"
            key={option.key}
            ref={(element) => {
              if (element) {
                optionRefs.current.set(option.key, element);
              } else {
                optionRefs.current.delete(option.key);
              }
            }}
            type="button"
            role="option"
            aria-selected={selected}
            disabled={args.disabled || !option.available}
            tabIndex={optionIndex === tabStopIndex ? 0 : -1}
            onKeyDown={(event) => moveFocus(event, optionIndex)}
            onClick={() => args.onChoose(option)}
            xstyle={[
              styles.modelRow,
              selected ? styles.modelRowSelected : styles.modelRowIdle,
            ]}
          >
            <span className={sx(styles.modelRowMark)} data-model-option-icon=""><ModelIcon
              providerId={option.providerId}
              model={option.model}
              className={sx(styles.modelRowIcon)}
            /></span>
            <span className={sx(styles.modelRowBody)}>
              <span className={sx(styles.modelRowTitleLine)}>
                <span className={sx(styles.modelRowTitle)} data-model-option-label="">
                  {presentation.label}
                </span>
                {option.isDefault ? (
                  <span className={sx(styles.modelRowDefaultBadge)}>
                    {i18n.t("composer:modelEffortSelector.copy")}</span>
                ) : null}
                {option.badge ? (
                  <span className={sx(styles.modelRowNoticeBadge)} title={option.description}>
                    {option.badge}
                  </span>
                ) : null}
              </span>
              {/* The price ends the second line, so it never takes the name's room. */}
              {presentation.capabilities.length > 0 ? (
                <span className={sx(styles.modelRowCapabilities)}>
                  <span className={sx(styles.modelRowCapabilityList)}>
                  {presentation.capabilities.map((capability) => (
                    <span
                      key={capability}
                      className={sx(styles.capabilityChip)}
                    >
                      {capability}
                    </span>
                  ))}
                  </span>
                  <ModelPrice model={option.model} xstyle={styles.modelRowPrice} />
                </span>
              ) : (
                <span className={sx(styles.modelRowDescriptionLine)}>
                  <span className={sx(styles.modelRowDescription)} data-model-option-detail="">
                    {option.description || option.model}
                  </span>
                  <ModelPrice model={option.model} xstyle={styles.modelRowPrice} />
                </span>
              )}
            </span>
          </AuiButton>
        );
      })}
    </div>
  );
}

function CatalogNotice(args: {
  catalog?: ModelSelectorCatalogState;
  selectedMissing: boolean;
  onRefresh?: () => void;
}) {
  useTranslation();
  return (
    <>
      {args.catalog?.status === "loading" ? (
        <div role="status" className={sx(styles.notice)}>
          <Loader aria-hidden="true" size="xs" variant="decode" />
          {i18n.t("composer:modelEffortSelector.catalogNotice")}</div>
      ) : null}
      {args.catalog?.status === "error" ? (
        <div
          role="alert"
          className={sx(styles.notice, styles.noticeAlignStart)}
        >
          <AlertCircle className={sx(styles.noticeIcon)} aria-hidden="true" />
          <span className={sx(styles.noticeBody)}>
            {args.catalog.detail || i18n.t("composer:modelEffortSelector.catalogNotice2")}
          </span>
          {args.onRefresh ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={args.onRefresh}
              className={sx(styles.retryButton)}
            >
              <RefreshCcw className={sx(styles.retryIcon)} />
              {i18n.t("composer:modelEffortSelector.catalogNotice3")}</Button>
          ) : null}
        </div>
      ) : null}
      {args.selectedMissing ? (
        <div role="alert" className={sx(styles.noticeError)}>
          {i18n.t("composer:modelEffortSelector.catalogNotice4")}</div>
      ) : null}
    </>
  );
}

export function ModelEffortSelector(args: ModelEffortSelectorProps) {
  useTranslation();
  const [openPanel, setOpenPanel] = useState<PanelMode | null>(null);
  const open = openPanel !== null;
  // The pin picker lists the models for the agent's turns: no Agents section,
  // and a pick pins instead of switching to Chat. Its Auto tab sets the Stave
  // Auto preference the agent's turns route with, as Chat's does.
  const pinMode = openPanel === "pin";
  const setOpen = (next: boolean) => setOpenPanel(next ? "selector" : null);
  const [query, setQuery] = useState("");
  const [showAllModels, setShowAllModels] = useState(false);
  // Two pieces of state on purpose: `railValue` is the tab that is showing, and
  // `providerId` remembers the last *provider* tab so leaving Auto and coming
  // back lands on the model list the user was reading, not on a reset.
  const agent = args.agents?.active ?? null;
  const agentActive = agent !== null;
  const [railValue, setRailValue] = useState<RailValue>(() =>
    agentActive ? AGENTS_TAB : args.value.isAuto ? AUTO_TAB : args.value.providerId,
  );
  const [providerId, setProviderId] = useState<ProviderId>(
    args.value.providerId,
  );
  const [context1M, setContext1M] = useState(() =>
    isClaudeContext1MModel(args.value.model),
  );
  const handledOpenTokenRef = useRef(args.openToken);
  const handledAgentsTokenRef = useRef(args.openAgentsToken);
  /** A tab an open request asked for; the open's reset lands on it once. */
  const requestedTabRef = useRef<RailValue | null>(null);
  /** A provider tab (and group) an open request asked for, until its models are listed. */
  const pendingOpenRequestRef = useRef<ModelSelectorOpenRequest | null>(null);
  const resetHandledForOpenRef = useRef(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const pinTriggerRef = useRef<HTMLButtonElement | null>(null);
  const updateModelRuntimePreference = useAppStore(
    (state) => state.updateModelRuntimePreference,
  );
  const modelRuntimePreferences = useAppStore(
    (state) => state.settings.modelRuntimePreferences,
  );
  const storeCursorEffort = useAppStore((state) =>
    args.value.providerId === "cursor" && !args.value.isAuto
      ? readCursorComposerSettings({
          settings: state.settings,
          model: args.value.model,
        }).effort
      : "medium",
  );
  const storeCursorFastMode = useAppStore((state) =>
    args.value.providerId === "cursor" && !args.value.isAuto
      ? readCursorComposerSettings({
          settings: state.settings,
          model: args.value.model,
        }).fastMode
      : false,
  );
  const cursorComposerControls = resolveCursorComposerControls({
    selectedModel: args.value,
    effortValue: args.effortValue,
    effortLabel: args.effortLabel,
    fastMode: args.fastMode,
    storeEffort: storeCursorEffort,
    storeFastMode: storeCursorFastMode,
  });
  const cursorParameterized = usesCursorParameterizedPicker(args.options);
  const autoOption = args.options.find((option) => option.isAuto);
  const showsAutoTab = pickerShowsAutoTab({
    hasAutoOption: Boolean(autoOption),
    pinMode,
    valueIsAuto: Boolean(args.value.isAuto),
    agent: args.agents ?? null,
  });
  const isAutoTab = railValue === AUTO_TAB;
  const isAgentsTab = railValue === AGENTS_TAB;
  // Auto has no list to search, and the Agents tab has no model list.
  const isListTab = !isAutoTab && !isAgentsTab;
  const searchesAgents = Boolean(args.agents) && !pinMode;
  const providerIds = useMemo(
    () =>
      listProviderIds().filter((candidate) =>
        args.options.some(
          (option) => !option.isAuto && option.providerId === candidate,
        ),
      ),
    [args.options],
  );
  const selectedClaudeBaseModel =
    args.value.providerId === "claude-code" && !args.value.isAuto
      ? getClaudeContextBaseModel(args.value.model).toLowerCase()
      : "";
  const providerOptions = useMemo(() => {
    const options = args.options.filter(
      (option) => !option.isAuto && option.providerId === providerId,
    );
    return providerId === "claude-code"
      ? collapseClaudeContextOptions({
          options,
          context1M: (baseModel) =>
            baseModel === selectedClaudeBaseModel
              ? context1M
              : (readClaudeContext1MPreference({
                  preferences: modelRuntimePreferences,
                  model: baseModel,
                }) ?? false),
        })
      : options;
  }, [
    args.options,
    context1M,
    modelRuntimePreferences,
    providerId,
    selectedClaudeBaseModel,
  ]);
  const defaultProviderOptions = useMemo(
    () =>
      listDefaultModelOptions({
        providerId,
        options: providerOptions,
        ...(args.modelVisibility ? { visibility: args.modelVisibility } : {}),
        ...(args.value.providerId === providerId
          ? { selectedModelKey: args.value.key }
          : {}),
      }),
    [
      args.modelVisibility,
      args.value.key,
      args.value.providerId,
      providerId,
      providerOptions,
    ],
  );
  const visibleOptions = useMemo(() => {
    const queryTerms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (queryTerms.length === 0) {
      return showAllModels ? providerOptions : defaultProviderOptions;
    }
    const matches = providerOptions.filter((option) => {
      const haystack = [option.label, option.model, option.description]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return queryTerms.every((term) => haystack.includes(term));
    });
    if (providerId !== "cursor") {
      return matches;
    }
    const matchingBaseModels = new Set(
      matches.map((option) => getCursorModelBaseId(option.model)),
    );
    return providerOptions.filter((option) =>
      matchingBaseModels.has(getCursorModelBaseId(option.model)),
    );
  }, [
    defaultProviderOptions,
    providerId,
    providerOptions,
    query,
    showAllModels,
  ]);
  const hideCursorVariantList =
    providerId === "cursor" && cursorParameterized;
  // The runtime's own models first, then one section per API connection,
  // each named above its rows with that connection's "Edit models".
  const modelSections = useMemo(() => {
    const listed = providerId !== "cursor" || cursorParameterized;
    return groupModelSections(visibleOptions).map((section) => ({
      ...section,
      effortful: section.options.filter((option) => listed && listModelEfforts(option).length > 0),
      effortless: section.options.filter((option) => listed && listModelEfforts(option).length === 0),
    }));
  }, [cursorParameterized, providerId, visibleOptions]);
  // In the grid the name lines up with its "Model" column header.
  const renderSectionHeading = (section: { heading?: string; accountProfileId?: string }, inGrid = false) => (
    <div className={sx(styles.modelGroupHeading, styles.modelGroupHeadingRow, inGrid && styles.modelGroupHeadingInGrid)}>
      <span>{section.heading}</span>
      {args.accountActions ? (
        <ModelGroupEditButton providerId={providerId} accountProfileId={section.accountProfileId} onNavigate={() => setOpen(false)} />
      ) : null}
    </div>
  );
  const canToggleAllModels =
    query.trim().length === 0 &&
    defaultProviderOptions.length < providerOptions.length;
  const catalog = args.catalogs?.[providerId];
  // The refresh control only makes sense for runtime-backed catalogs (the ones
  // fetched from a provider CLI). A static built-in catalog stays "ready" and
  // non-dynamic, so refreshing it would be a no-op; loading/error states also
  // only occur for runtime catalogs.
  const isRuntimeCatalog =
    catalog?.isDynamic === true ||
    catalog?.status === "loading" ||
    catalog?.status === "error";
  const selectedMissing =
    !args.value.isAuto &&
    args.value.providerId === providerId &&
    catalog?.status === "ready" &&
    !args.options.some((option) => option.key === args.value.key);
  const selectedEffort = resolveSelectedModelEffort({
    value: args.value,
    effortValue: cursorComposerControls.effortValue,
  });
  // Stave Auto picks the effort with the model on every turn, so it shows none
  // of its own; once a turn is routed, its label names the effort it used.
  const selectedEffortLabel =
    args.value.isAuto || (args.value.providerId === "cursor" && !cursorParameterized)
      ? undefined
      : (listModelEfforts(args.value).find(
          (effort) => effort.value === selectedEffort,
        )?.label ?? cursorComposerControls.effortLabel);
  const supportsContext1M = supportsClaudeContextToggle({
    options: args.options,
    option: args.value,
  });
  const displayLabel =
    args.value.providerId === "claude-code"
      ? getClaudeContextBaseLabel(args.value.label)
      : args.value.providerId === "cursor"
        ? getCursorModelPresentation(args.value).label
        : args.value.label;
  // How far the current pick reaches; none for Auto, which resolves per turn.
  const pinScope = resolveModelPinScope({
    selection: { isAuto: args.value.isAuto, label: displayLabel },
    autoAvailable: args.agents?.active ? args.agents.autoAvailable : args.options.some((option) => option.isAuto),
    agentRoute: args.agents?.active ? args.agents.route : null,
  });

  const showTab = (next: RailValue) => {
    // The person chose a tab; a waiting open request must not move them.
    pendingOpenRequestRef.current = null;
    if (next === railValue) {
      return;
    }
    setRailValue(next);
    if (next !== AUTO_TAB && next !== AGENTS_TAB) {
      setProviderId(next);
    }
    setQuery("");
    setShowAllModels(false);
  };

  const chooseModel = (
    option: ModelSelectorOption,
    effort?: ModelEffortValue,
  ) => {
    // Fast and 1M are last-used per provider+model. Never copy the currently
    // displayed toggle onto the model the user just picked — that is what
    // made a Cursor Instant Fast selection turn Codex Fast on.
    persistModelPickerPreferences({
      option,
      effort,
      updateModelRuntimePreference,
    });
    const picked = {
      selection: option,
      ...(effort ? { effort } : {}),
    };
    // In the pin picker the pick binds the agent's turns; anywhere else a
    // model is Chat and the host releases the task's agent.
    if (pinMode && args.agents) {
      args.agents.onPin(picked);
    } else {
      args.onSelect(picked);
    }
    setOpen(false);
  };

  const toggleContext1M = () => {
    const enabled = !isClaudeContext1MModel(args.value.model);
    const selection = resolveClaudeContextOption({
      options: args.options,
      option: args.value,
      context1M: enabled,
    });
    setContext1M(enabled);
    updateModelRuntimePreference({
      providerId: "claude-code",
      model: getClaudeContextBaseModel(args.value.model),
      patch: { context1M: enabled },
    });
    args.onSelect({
      selection,
      ...(args.effortValue ? { effort: args.effortValue } : {}),
    });
  };

  // Reset once per open, not on every dependency change.
  //
  // `providerIds` is derived from `args.options`, which gets a new identity each
  // time a runtime model catalog resolves or refreshes. Re-running this body on
  // that change snapped the open popover back to the selected model's provider
  // tab and wiped whatever the user had typed, mid-search.
  useEffect(() => {
    if (!open) {
      resetHandledForOpenRef.current = false;
      pendingOpenRequestRef.current = null;
      return;
    }
    if (resetHandledForOpenRef.current) {
      return;
    }
    resetHandledForOpenRef.current = true;
    const startProviderId = args.value.isAuto
      ? (providerIds[0] ?? "claude-code")
      : args.value.providerId;
    const requestedTab = pinMode ? null : requestedTabRef.current;
    requestedTabRef.current = null;
    // An open request names a provider tab; until that provider has models the
    // usual tab shows and the request waits (see the effect below).
    const openRequest = pinMode ? null : pendingOpenRequestRef.current;
    const requestedProvider = openRequest && isModelSelectorOpenRequestReady({ request: openRequest, providerIds, options: args.options })
      ? openRequest.providerId
      : null;
    if (requestedProvider) pendingOpenRequestRef.current = null;
    setRailValue(
      requestedProvider ??
      requestedTab ??
      (pinMode
        ? args.value.isAuto && showsAutoTab
          ? AUTO_TAB
          : startProviderId
        : agentActive
          ? AGENTS_TAB
          : args.value.isAuto
            ? AUTO_TAB
            : args.value.providerId),
    );
    setProviderId(requestedProvider ?? startProviderId);
    setContext1M(isClaudeContext1MModel(args.value.model));
    setQuery("");
    setShowAllModels(false);
    // The reset runs once per open; options arriving later go through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    agentActive,
    args.value.isAuto,
    args.value.model,
    args.value.providerId,
    open,
    pinMode,
    providerIds,
    showsAutoTab,
  ]);

  useEffect(() => {
    if (
      !shouldOpenModelSelector({
        openToken: args.openToken,
        disabled: args.disabled,
        lastHandledOpenToken: handledOpenTokenRef.current,
      })
    ) {
      return;
    }
    handledOpenTokenRef.current = args.openToken;
    pendingOpenRequestRef.current = args.openRequest ?? null;
    setOpenPanel("selector");
    // `openRequest` rides with the token that asked for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args.disabled, args.openToken]);

  // A request that was not ready when the selector opened (the provider was
  // still being checked after an account switch) moves to its tab once the
  // provider's models arrive. Picking a tab or closing the selector drops it.
  useEffect(() => {
    const request = pendingOpenRequestRef.current;
    if (!open || !request || !resetHandledForOpenRef.current) return;
    if (!isModelSelectorOpenRequestReady({ request, providerIds, options: args.options })) return;
    pendingOpenRequestRef.current = null;
    setRailValue(request.providerId);
    setProviderId(request.providerId);
    setQuery("");
    setShowAllModels(false);
  }, [args.options, open, providerIds]);

  useEffect(() => {
    if (args.openAgentsToken === undefined || args.openAgentsToken === handledAgentsTokenRef.current) return;
    handledAgentsTokenRef.current = args.openAgentsToken;
    if (args.disabled || !args.agents) return;
    requestedTabRef.current = AGENTS_TAB;
    setOpenPanel("selector");
  }, [args.agents, args.disabled, args.openAgentsToken]);

  // The same popover content serves both triggers; only one is ever open.
  const popoverContent = (
    <PopoverContent
      align="start"
      side="top"
      sideOffset={8}
      collisionPadding={8}
      collisionAvoidance={{
        side: "shift",
        align: "shift",
        fallbackAxisSide: "none",
      }}
      finalFocus={pinMode ? pinTriggerRef : triggerRef}
      aria-label={pinMode ? i18n.t("composer:modelEffortSelector.ariaLabel2") : i18n.t("composer:modelEffortSelector.ariaLabel3")}
      // Search + footer chrome is ~7.5rem. Each model row is ~3.5rem
      // (min-h-11 plus row padding/gap), so 25rem keeps five rows in
      // view and everything below reachable by scrolling.
      xstyle={styles.popover}
      className="model-effort-popover"
    >
      <Tabs
        value={railValue}
        onValueChange={(value) => showTab(value as RailValue)}
        orientation="vertical"
        xstyle={styles.tabs}
      >
        <SelectionRail
          label={searchesAgents ? i18n.t("composer:modelEffortSelector.label") : i18n.t("composer:modelEffortSelector.label2")}
          value={railValue}
          onPreview={(value) => showTab(value as RailValue)}
          items={planPickerRail({
            providerIds,
            hasAuto: showsAutoTab,
            hasAgents: searchesAgents,
          }).map((tab) => {
            if (tab.kind === "auto") {
              return {
                value: AUTO_TAB,
                label: "Stave Auto",
                icon: (
                  <Sparkles
                    className={sx(styles.railAutoIcon)}
                    aria-hidden="true"
                  />
                ),
              };
            }
            if (tab.kind === "agents") {
              return {
                value: AGENTS_TAB,
                label: i18n.t("composer:modelEffortSelector.label3"),
                icon: (
                  <Bot
                    className={sx(styles.railAutoIcon)}
                    aria-hidden="true"
                  />
                ),
                count: args.agents?.count ?? 0,
                noun: "agents" as const,
                divider: tab.divider,
              };
            }
            const candidate = tab.value as ProviderId;
            const providerModels = args.options.filter(
              (option) => !option.isAuto && option.providerId === candidate,
            );
            return {
              value: candidate as string,
              label: getProviderLabel({ providerId: candidate }),
              icon: (
                <ModelIcon
                  providerId={candidate}
                  className={sx(styles.railIcon)}
                />
              ),
              count:
                candidate === "cursor"
                  ? groupCursorModelOptions(providerModels).length
                  : providerModels.length,
              heading: tab.heading,
            };
          })}
        />

        <div className={sx(styles.panel)}>
          {/* The Auto tab is the route itself: its preference list replaces the row. */}
          {pinMode && agent && args.agents?.route && !isAutoTab ? (
            <AgentRouteRow
              agentName={getAgentDisplayName(agent)}
              route={args.agents.route}
              fixedModel={args.agents.fixedModel}
              autoAvailable={args.agents.autoAvailable}
              onSelect={() => {
                if (args.agents?.route === "pinned") args.agents.onUnpin();
                setOpen(false);
              }}
            />
          ) : null}
          {!isAutoTab ? (
            <div className={sx(styles.searchBar)}>
              <div className={sx(styles.searchField)}>
                <Search
                  className={sx(styles.searchIcon)}
                  aria-hidden="true"
                />
                <Input
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  aria-label={searchesAgents ? i18n.t("composer:modelEffortSelector.ariaLabel4") : i18n.t("composer:modelEffortSelector.ariaLabel5")}
                  placeholder={searchesAgents ? i18n.t("composer:modelEffortSelector.placeholder") : i18n.t("composer:modelEffortSelector.placeholder2")}
                  className={sx(styles.searchInput)}
                />
              </div>
              {isListTab && args.onRefreshCatalogs && catalog && isRuntimeCatalog ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={i18n.t("composer:modelEffortSelector.ariaLabel6")}
                  title={i18n.t("composer:modelEffortSelector.title")}
                  disabled={args.disabled || catalog.status === "loading"}
                  onClick={() => args.onRefreshCatalogs?.()}
                  className={sx(styles.actionButton)}
                >
                  <RefreshCcw
                    className={sx(
                      styles.refreshIcon,
                      catalog.status === "loading" &&
                        styles.refreshIconSpinning,
                    )}
                    aria-hidden="true"
                  />
                  <span className={sx(styles.refreshLabel)}>{i18n.t("composer:modelEffortSelector.popoverContent")}</span>
                </Button>
              ) : null}
            </div>
          ) : null}

          {isListTab ? (
            <CatalogNotice
              catalog={catalog}
              selectedMissing={selectedMissing}
              onRefresh={args.onRefreshCatalogs}
            />
          ) : null}

          {searchesAgents && args.agents ? (
            <TabsContent value={AGENTS_TAB} xstyle={styles.tabContentAuto}>
              {isAgentsTab
                ? args.agents.renderPanel({ variant: "tab", query, close: () => setOpen(false) })
                : null}
            </TabsContent>
          ) : null}

          {/* In the pin picker a preference routes the agent's turns through
              Stave Auto again; the agent stays assigned. */}
          {autoOption && showsAutoTab ? (
            <TabsContent value={AUTO_TAB} xstyle={styles.tabContentAuto}>
              {isAutoTab ? (
                <AutoRoutingProfileList
                  {...(autoOption.description
                    ? { description: autoOption.description }
                    : {})}
                  available={autoOption.available}
                  selected={Boolean(args.value.isAuto)}
                  disabled={args.disabled}
                  onChoose={() => chooseModel(autoOption)}
                />
              ) : null}
            </TabsContent>
          ) : null}

          {providerIds.map((candidate) => (
            <TabsContent
              key={candidate}
              value={candidate}
              xstyle={styles.tabContent}
            >
              {candidate === providerId ? (
                visibleOptions.length === 0 ? (
                  <div className={sx(styles.empty)}>
                    {query.trim().length > 0
                      ? i18n.t("composer:modelEffortSelector.copy2")
                      : i18n.t("composer:modelEffortSelector.copy3")}
                  </div>
                ) : (
                  <>
                    {providerId === "cursor" && !hideCursorVariantList ? (
                      <CursorModelConfigList
                        options={visibleOptions}
                        selectedModelKey={
                          !args.value.isAuto &&
                          args.value.providerId === providerId
                            ? args.value.key
                            : undefined
                        }
                        disabled={args.disabled}
                        onChoose={chooseModel}
                      />
                    ) : null}
                    {/* One grid for every section, so all rows share the
                        effort columns; a connection's name heads its rows. */}
                    <ModelEffortGrid
                      providerId={providerId}
                      options={modelSections.flatMap((section) => section.effortful)}
                      headings={new Map(modelSections.flatMap((section) =>
                        section.heading && section.effortful[0]
                          ? [[section.effortful[0].key, renderSectionHeading(section, true)] as const]
                          : []))}
                      selectedModelKey={
                        !args.value.isAuto &&
                        args.value.providerId === providerId
                          ? args.value.key
                          : undefined
                      }
                      selectedEffort={
                        args.value.providerId === providerId
                          ? selectedEffort
                          : undefined
                      }
                      disabled={args.disabled}
                      onChoose={chooseModel}
                    />
                    {modelSections.map((section) => section.effortless.length > 0 ? (
                    <Fragment key={section.key}>
                    {section.heading && (section.accountProfileId || section.effortful.length === 0)
                      ? renderSectionHeading(section) : null}
                    <ModelOnlyList
                      providerId={providerId}
                      options={section.effortless}
                      selectedModelKey={
                        !args.value.isAuto &&
                        args.value.providerId === providerId
                          ? args.value.key
                          : undefined
                      }
                      disabled={args.disabled}
                      onChoose={chooseModel}
                    />
                    </Fragment>
                    ) : null)}
                  </>
                )
              ) : null}
              {/* One search box for both sections: agents that match the
                  model search sit under the model results. */}
              {candidate === providerId &&
              searchesAgents &&
              args.agents &&
              query.trim().length > 0
                ? args.agents.renderPanel({
                    variant: "matches",
                    query,
                    close: () => setOpen(false),
                  })
                : null}
            </TabsContent>
          ))}

          {canToggleAllModels && isListTab ? (
            <div className={sx(styles.showAllFooter)}>
              <AuiButton
                layout="host"
                type="button"
                onClick={() => setShowAllModels((value) => !value)}
                xstyle={styles.showAllButton}
              >
                <span>
                  {showAllModels
                    ? i18n.t("composer:modelEffortSelector.popoverContent2")
                    : i18n.t("composer:modelEffortSelector.popoverContent3")}
                </span>
                <span className={sx(styles.showAllCount)}>
                  {showAllModels
                    ? defaultProviderOptions.length
                    : providerOptions.length}
                </span>
              </AuiButton>
            </div>
          ) : null}
          {pinScope ? (
            <p className={sx(styles.pinScope)} data-testid="model-pin-scope">
              <Pin aria-hidden="true" className={sx(styles.pinScopeIcon)} />
              <span>{describeModelPinScope(pinScope)}</span>
            </p>
          ) : null}
          {args.accountActions && !pinMode ? (
            <ModelPickerAccountFooter onNavigate={() => setOpen(false)} />
          ) : null}
        </div>
      </Tabs>
    </PopoverContent>
  );

  // The effort rides on both trigger forms.
  const effortSuffix = selectedEffortLabel ? (
    <>
      <span aria-hidden="true" className={sx(styles.triggerDot)}>
        ·
      </span>
      <span className={sx(styles.triggerEffort)}>{selectedEffortLabel}</span>
    </>
  ) : null;

  return (
    // Three independent buttons, not a segmented control. Fast and 1M are
    // toggles that happen to sit beside the model they qualify — they are not
    // parts of one object — so they keep their own rounding and their own gap
    // instead of borrowing the model button's corners across a hairline.
    //
    // While an agent runs the task the model button becomes one control with
    // two segments: who works, and which model its turns use.
    <div
      role="group"
      data-model-effort-control="true"
      aria-label={i18n.t("composer:modelEffortSelector.ariaLabel7")}
      className={sx(styles.group)}
    >
      {agent && args.agents ? (
        <div
          role="group"
          aria-label={i18n.t("composer:modelEffortSelector.ariaLabel8")}
          data-agent-segments="true"
          className={sx(styles.segments)}
        >
          <Popover open={openPanel === "selector"} onOpenChange={setOpen}>
            <PopoverTrigger
              render={
                <AuiButton
                  layout="host"
                  ref={triggerRef}
                  type="button"
                  disabled={args.disabled}
                  aria-label={i18n.t("composer:modelEffortSelector.ariaLabel9", { value1: getAgentDisplayName(agent) })}
                  data-agent-active="true"
                  title={i18n.t("composer:modelEffortSelector.title2")}
                  xstyle={[
                    styles.trigger,
                    styles.segment,
                    styles.segmentStart,
                    openPanel === "selector" && styles.triggerOpen,
                  ]}
                />
              }
            >
              <AgentAvatar agent={agent} size="xs" aria-label={null} />
              <span className={sx(styles.triggerLabel, styles.triggerAgent)}>
                {getAgentDisplayName(agent)}
              </span>
              <ChevronDown aria-hidden="true" className={sx(styles.segmentChevron)} />
            </PopoverTrigger>
            {popoverContent}
          </Popover>
          <span aria-hidden="true" className={sx(styles.segmentDivider)} />
          <Popover
            open={pinMode}
            onOpenChange={(next) => setOpenPanel(next ? "pin" : null)}
          >
            <PopoverTrigger
              render={
                <AuiButton
                  layout="host"
                  ref={pinTriggerRef}
                  type="button"
                  disabled={args.disabled}
                  aria-label={
                    args.value.isAuto
                      ? i18n.t("composer:modelEffortSelector.ariaLabel10", { value1: getAgentDisplayName(agent), value2: displayLabel })
                      : i18n.t("composer:modelEffortSelector.ariaLabel11", { value1: displayLabel, value2: args.agents.route === "pinned" ? i18n.t("composer:modelEffortSelector.extraCopy54") : i18n.t("composer:modelEffortSelector.extraCopy55"), value3: getAgentDisplayName(agent), value4: selectedEffortLabel
                            ? i18n.t("composer:modelEffortSelector.extraCopy57", { value1: selectedEffortLabel })
                            : "" })
                  }
                  data-agent-route={args.agents.route ?? undefined}
                  title={i18n.t("composer:modelEffortSelector.title3", { value1: getAgentDisplayName(agent) })}
                  xstyle={[
                    styles.trigger,
                    styles.segment,
                    styles.segmentEnd,
                    pinMode && styles.triggerOpen,
                  ]}
                />
              }
            >
              {args.value.isAuto ? (
                <Sparkles className={sx(styles.triggerAccentIcon)} />
              ) : (
                <>
                  {args.agents.route === "pinned" && args.agents.autoAvailable ? (
                    <>
                      <span className={sx(styles.segmentPinned)}>{i18n.t("composer:modelEffortSelector.modelEffortSelector")}</span>
                      <span aria-hidden="true" className={sx(styles.triggerDot)}>
                        ·
                      </span>
                    </>
                  ) : null}
                  <ModelIcon
                    providerId={args.value.providerId}
                    model={args.value.model}
                    className={sx(styles.triggerIcon)}
                  />
                </>
              )}
              <span className={sx(styles.triggerLabel)}>{displayLabel}</span>
              {effortSuffix}
              <ChevronDown aria-hidden="true" className={sx(styles.segmentChevron)} />
            </PopoverTrigger>
            {popoverContent}
          </Popover>
        </div>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <AuiButton
                layout="host"
                ref={triggerRef}
                type="button"
                disabled={args.disabled}
                aria-label={
                  args.value.isAuto
                    ? i18n.t("composer:modelEffortSelector.ariaLabel12", { value1: displayLabel })
                    : i18n.t("composer:modelEffortSelector.ariaLabel13", { value1: displayLabel, value2: selectedEffortLabel
                          ? i18n.t("composer:modelEffortSelector.extraCopy57", { value1: selectedEffortLabel })
                          : "" })
                }
                title={i18n.t("composer:modelEffortSelector.title4")}
                xstyle={[styles.trigger, open && styles.triggerOpen]}
              />
            }
          >
            {args.value.isAuto ? (
              <Sparkles className={sx(styles.triggerAccentIcon)} />
            ) : (
              <ModelIcon
                providerId={args.value.providerId}
                model={args.value.model}
                className={sx(styles.triggerIcon)}
              />
            )}
            <span className={sx(styles.triggerLabel)}>{displayLabel}</span>
            {effortSuffix}
          </PopoverTrigger>
          {popoverContent}
        </Popover>
      )}


      {!args.value.isAuto &&
      (args.value.providerId === "codex" ||
        (args.value.providerId === "cursor" && cursorParameterized)) &&
      args.showFastMode !== false ? (
        <Tooltip content={i18n.t("composer:modelEffortSelector.ariaLabel14", { value1: cursorComposerControls.fastMode ? i18n.t("composer:modelEffortSelector.extraCopy60") : i18n.t("composer:modelEffortSelector.extraCopy61") })}>
          <AuiButton
            layout="host"
            type="button"
            aria-label={i18n.t("composer:modelEffortSelector.ariaLabel14", { value1: cursorComposerControls.fastMode ? i18n.t("composer:modelEffortSelector.extraCopy60") : i18n.t("composer:modelEffortSelector.extraCopy61") })}
            aria-pressed={cursorComposerControls.fastMode ?? false}
            disabled={args.disabled}
            onClick={() => {
              const enabled = !(cursorComposerControls.fastMode ?? false);
              if (args.value.providerId === "cursor") {
                updateModelRuntimePreference({
                  providerId: "cursor",
                  model: args.value.model,
                  patch: { fastMode: enabled },
                });
              }
              args.onFastModeChange?.(enabled);
            }}
            xstyle={[
              styles.capabilityToggle,
              styles.capabilityToggleIconOnly,
              cursorComposerControls.fastMode &&
                styles.capabilityToggleFastActive,
            ]}
          >
            <Zap
              className={sx(
                styles.toggleIcon,
                cursorComposerControls.fastMode && styles.toggleIconFilled,
              )}
              aria-hidden="true"
            />
          </AuiButton>
        </Tooltip>
      ) : null}

      {supportsContext1M ? (
        <AuiButton
          layout="host"
          type="button"
          aria-label={i18n.t("composer:remaining.presentationCopy140", { v1: isClaudeContext1MModel(args.value.model) ? i18n.t("composer:modelEffortSelector.extraCopy60") : i18n.t("composer:modelEffortSelector.extraCopy61") })}
          aria-pressed={isClaudeContext1MModel(args.value.model)}
          disabled={args.disabled}
          onClick={toggleContext1M}
          xstyle={[
            styles.capabilityToggle,
            styles.capabilityToggleMono,
            isClaudeContext1MModel(args.value.model) &&
              styles.capabilityToggleContextActive,
          ]}
        >
          1M
        </AuiButton>
      ) : null}
    </div>
  );
}
