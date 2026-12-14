import { i18n, useTranslation } from "@/i18n";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { ArrowUpDown, CornerDownLeft, Pin, PinOff } from "lucide-react";
import { VisuallyHidden } from "@/components/aui/components/VisuallyHidden";
import { SearchablePicker } from "./settings-searchable-picker";
import { SegmentedControl } from "@/components/system/SegmentedControl";
import { SearchHighlight } from "@/components/system/SearchHighlight";
import { cx, sx } from "@/components/aui/utils/stylex";
import {
  Badge,
  Button,
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  Kbd,
} from "@/components/ui";
import { ModelIcon } from "@/components/ai-elements/model-icon";
import { listAllCustomThemes } from "@/lib/themes/apply";
import {
  buildCommandPaletteGroups,
  recordRecentCommandPaletteAction,
  searchCommandPaletteGroups,
  toggleCommandPalettePinnedAction,
  type CommandPaletteAction,
  type CommandPaletteRuntimeContext,
} from "@/components/layout/command-palette-registry";
import { useAppStore } from "@/store/app.store";
import {
  buildCommandPaletteLeaves,
  rankCommandPaletteLeaves,
  startTaskInRepository,
  type CommandPaletteLeaf,
  type CommandPaletteLocation,
} from "./command-palette-leaves";
import {
  filterSectionsForTaskScope,
  openTaskSearchResult,
  renderTaskSearchGroup,
  usePaletteTaskSearch,
  type PaletteTaskScope,
} from "./command-palette-task-search";
import { useContentSearch, renderContentSearchGroup, openContentSearchResult } from "./content-search-results";
import { commandPaletteStyles } from "./global-command-palette.styles";

const NO_LEAVES: readonly CommandPaletteLeaf[] = [];

function readPaletteLocation(): CommandPaletteLocation {
  const state = useAppStore.getState();
  return {
    repositoryPath: state.repositoryPath,
    activeWorkspaceId: state.activeWorkspaceId,
    workspaceIds: state.workspaces.map((workspace) => workspace.id),
  };
}

interface GlobalCommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  runtimeContext: CommandPaletteRuntimeContext;
}

export function GlobalCommandPalette(args: GlobalCommandPaletteProps) {
  useTranslation();
  const updateSettings = useAppStore((state) => state.updateSettings);
  const [query, setQuery] = useState("");
  const [selectedActionId, setSelectedActionId] = useState("");
  const scopeLabelId = useId();
  const [pinAnnouncement, setPinAnnouncement] = useState("");
  const [taskScope, setTaskScope] = useState<PaletteTaskScope>("workspace");
  const [repository, setRepository] = useState("");
  const [period, setPeriod] = useState("0");
  const since = useMemo(() => period === "0" ? undefined :
    new Date(Date.now() - Number(period) * 86400000).toISOString(), [period]);
  const filters = taskScope === "all" ? { repositoryPath: repository || undefined, since } : {};
  const contentSearch = useContentSearch({ query, enabled: args.open, ...filters });
  const taskSearch = usePaletteTaskSearch({ query, ...filters, enabled: args.open && taskScope === "all" });
  const sections = useMemo(
    () => buildCommandPaletteGroups(args.runtimeContext),
    [args.runtimeContext, i18n.language],
  );
  const visibleSections = useMemo(
    () => filterSectionsForTaskScope(searchCommandPaletteGroups({ groups: sections, query }), taskScope),
    [query, sections, taskScope],
  );
  // Options inside commands (a theme, an appearance mode, a repository to
  // start a task in). Built once per palette context, ranked per keystroke.
  const userCustomThemes = useAppStore((state) => state.settings.userCustomThemes);
  const themeMode = useAppStore((state) => state.settings.themeMode);
  const customThemeId = useAppStore((state) => state.settings.customThemeId);
  const { commands, repositories } = args.runtimeContext;
  const leaves = useMemo(
    () =>
      args.open
        ? buildCommandPaletteLeaves({
            themes: listAllCustomThemes({ userThemes: userCustomThemes }),
            activeThemeId: customThemeId,
            appearanceMode: themeMode,
            repositories,
            actions: {
              applyTheme: (themeId) => updateSettings({ patch: { customThemeId: themeId } }),
              setAppearanceMode: (mode) =>
                updateSettings({ patch: { themeMode: mode, customThemeId: null } }),
              newTaskInRepository: async (repository) => {
                await startTaskInRepository({
                  repository,
                  openRepository: commands.openRepository,
                  createTask: commands.createTask,
                  readLocation: readPaletteLocation,
                });
              },
            },
          })
        : NO_LEAVES,
    [args.open, commands, customThemeId, i18n.language, repositories, themeMode, updateSettings, userCustomThemes],
  );
  const leafSuggestions = useMemo(
    () => rankCommandPaletteLeaves({ leaves, query }),
    [leaves, query],
  );
  const searchResultCount = taskSearch.status === "idle" ? 0 : taskSearch.results.length;
  const actionById = useMemo(
    () =>
      new Map(
        sections.flatMap((section) =>
          section.items.map((action) => [action.id, action] as const),
        ),
      ),
    [sections],
  );
  const visibleActionIds = useMemo(
    () =>
      new Set(
        visibleSections.flatMap((section) =>
          section.items.map((action) => action.id),
        ),
      ),
    [visibleSections],
  );
  // Only a command on screen can be pinned; an option or a command the query
  // filtered away cannot.
  const selectedAction = visibleActionIds.has(selectedActionId)
    ? actionById.get(selectedActionId)
    : undefined;
  const selectedActionIsPinned = Boolean(
    selectedAction &&
    args.runtimeContext.preferences.pinnedIds.includes(selectedAction.id),
  );
  const selectedActionCanBePinned = Boolean(
    selectedAction && selectedAction.customizable !== false,
  );
  const actionCount = useMemo(
    () => sections.reduce((count, section) => count + section.items.length, 0),
    [sections],
  );
  const resultCount = useMemo(
    () =>
      visibleSections.reduce(
        (count, section) => count + section.items.length,
        0,
      ) + searchResultCount + leafSuggestions.length + contentSearch.results.reduce((sum, result) => sum + (result.parentTaskId ? 2 : 1), 0),
    [contentSearch.results, leafSuggestions.length, searchResultCount, visibleSections],
  );

  useEffect(() => {
    if (args.open) {
      return;
    }
    setRepository("");
    setPeriod("0");
    setQuery("");
    setSelectedActionId("");
    setPinAnnouncement("");
    setTaskScope("workspace");
  }, [args.open]);

  const toggleSelectedActionPin = useCallback(() => {
    if (!selectedAction || selectedAction.customizable === false) {
      return;
    }
    const next = toggleCommandPalettePinnedAction({
      commandId: selectedAction.id,
      hiddenIds: args.runtimeContext.preferences.hiddenIds,
      pinnedIds: args.runtimeContext.preferences.pinnedIds,
    });
    updateSettings({
      patch: {
        commandPaletteHiddenCommandIds: next.hiddenIds,
        commandPalettePinnedCommandIds: next.pinnedIds,
      },
    });
    setPinAnnouncement(
      i18n.t(next.isPinned ? "shell:globalCommandPalette.pinnedAnnouncement" : "shell:globalCommandPalette.unpinnedAnnouncement", { title: selectedAction.title }),
    );
  }, [
    args.runtimeContext.preferences.hiddenIds,
    args.runtimeContext.preferences.pinnedIds,
    selectedAction,
    updateSettings,
  ]);

  const handleCommandKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.key.toLocaleLowerCase() === "p"
      ) {
        event.preventDefault();
        toggleSelectedActionPin();
      }
    },
    [toggleSelectedActionPin],
  );

  const renderAction = (
    action: CommandPaletteAction,
    options: { recordRecent: boolean },
  ) => {
    const Icon = action.icon;
    return (
      <CommandItem
        key={action.id}
        value={action.id}
        onSelect={() => {
          args.onOpenChange(false);
          // Leaves are rebuilt per context, so only commands are remembered.
          if (options.recordRecent) {
            updateSettings({
              patch: {
                commandPaletteRecentCommandIds:
                  recordRecentCommandPaletteAction({
                    commandId: action.id,
                    recentIds:
                      args.runtimeContext.preferences.recentIds,
                  }),
              },
            });
          }
          void action.run();
        }}
        className={sx(commandPaletteStyles.item)}
      >
        {action.providerIcon ? (
          <div className={sx(commandPaletteStyles.itemIconBox)}>
            <ModelIcon
              providerId={action.providerIcon}
              className={sx(commandPaletteStyles.itemIcon)}
            />
          </div>
        ) : Icon ? (
          <div
            className={sx(
              commandPaletteStyles.itemIconBox,
              commandPaletteStyles.itemIconBoxMuted,
            )}
          >
            <Icon className={sx(commandPaletteStyles.itemIcon)} />
          </div>
        ) : null}
        <div className={sx(commandPaletteStyles.itemBody)}>
          <div className={sx(commandPaletteStyles.itemTitleRow)}>
            <span className={sx(commandPaletteStyles.itemTitle)}>
              <SearchHighlight text={action.title} query={query} />
            </span>
            {action.source === "contributed" ? (
              <Badge
                variant="outline"
                className={sx(commandPaletteStyles.extBadge)}
              >
                {i18n.t("shell:globalCommandPalette.ext")}
              </Badge>
            ) : null}
            {action.contextLabel ? (
              <Badge
                variant="secondary"
                className={sx(commandPaletteStyles.contextBadge)}
              >
                {action.contextLabel}
              </Badge>
            ) : null}
          </div>
          {action.subtitle ? (
            <p className={sx(commandPaletteStyles.itemSubtitle)}>
              <SearchHighlight text={action.subtitle} query={query} />
            </p>
          ) : null}
        </div>
        {action.shortcut ? (
          <CommandShortcut>{action.shortcut}</CommandShortcut>
        ) : null}
      </CommandItem>
    );
  };

  return (
    <CommandDialog
      open={args.open}
      onOpenChange={args.onOpenChange}
      title={i18n.t("shell:globalCommandPalette.commandPalette")}
      description={i18n.t("shell:globalCommandPalette.runWorkspaceCommandsSwitchContextAndOpen")}
      // `t-palette`: a keyboard surface opens with a short fade and a 4px
      // drop instead of the modal's scale (globals.css).
      className={cx(sx(commandPaletteStyles.dialog), "t-palette")}
    >
      <Command
        key={args.open ? "open" : "closed"}
        className={sx(commandPaletteStyles.frame)}
        shouldFilter={false}
        loop
        // The list's own highlight is the one selection: it is the row drawn
        // as selected, the row Enter runs and the row Alt+P pins. A new query
        // or a new result list starts on the first row (suggested options
        // lead, so they come ahead of older task results still on screen).
        onValueChange={setSelectedActionId}
        onKeyDown={handleCommandKeyDown}
      >
        <CommandInput
          autoFocus
          value={query}
          onValueChange={setQuery}
          placeholder={i18n.t("shell:globalCommandPalette.findACommandTaskWorkspaceOrSetting")}
        />
        <div className={sx(commandPaletteStyles.scopeRow)}>
          <span id={scopeLabelId} className={sx(commandPaletteStyles.scopeLabel)}>
            {i18n.t("shell:taskSearch.scopeLabel")}
          </span>
          <SegmentedControl
            aria-labelledby={scopeLabelId}
            value={taskScope}
            onValueChange={setTaskScope}
            // Keep typing in the search field while switching.
            keepFocusOnPointer
            options={[
              { value: "workspace", label: i18n.t("shell:taskSearch.scopeWorkspace"), testId: "task-scope-workspace" },
              { value: "all", label: i18n.t("shell:taskSearch.scopeAll"), testId: "task-scope-all" },
            ]}
          />
        </div>
        {taskScope === "all" ? (
          <div className={sx(commandPaletteStyles.scopeRow, commandPaletteStyles.filters)}>
            {window.api?.persistence?.searchTaskContent ? <div className={sx(commandPaletteStyles.repository)}>
              <SearchablePicker value={repository || "*"} size="sm"
                aria-label={i18n.t("composer:editing.filter")}
                placeholder={i18n.t("composer:editing.all")}
                searchPlaceholder={i18n.t("composer:editing.filter")}
                emptyText={i18n.t("composer:editing.empty")}
                options={[
                  { value: "*", label: i18n.t("composer:editing.all") },
                  ...repositories.map((item) => ({
                    value: item.repositoryPath, label: item.repositoryName, detail: item.repositoryPath,
                  })),
                ]}
                onSelect={(value) => setRepository(value === "*" ? "" : value)}
              />
            </div> : null}
            <SegmentedControl aria-label={i18n.t("composer:editing.period")}
              value={period} onValueChange={setPeriod} keepFocusOnPointer
              options={[
                { value: "0", label: i18n.t("composer:editing.any") },
                { value: "7", label: i18n.t("composer:editing.week") },
                { value: "30", label: i18n.t("composer:editing.month") },
              ]}
            />
          </div>
        ) : null}
        <CommandList className={sx(commandPaletteStyles.list)}>
          {/*
            Gated on this palette's own result count. `Command.Empty` wraps Base
            UI's `Autocomplete.Empty`, whose emptiness is derived from the item
            collection IT filtered — and this palette runs `shouldFilter={false}`
            and filters into `visibleSections` itself, so that collection is not
            the thing on screen. Ungated it mounted an 80px padded block above
            every result list, which is the blank band that appeared between the
            query row and the first group.
          */}
          {visibleSections.length === 0 &&
          leafSuggestions.length === 0 &&
          contentSearch.status === "idle" && taskScope === "workspace" ? (
            <CommandEmpty className={sx(commandPaletteStyles.empty)}>
              <p className={sx(commandPaletteStyles.emptyTitle)}>
                {query.trim()
                  ? i18n.t("shell:globalCommandPalette.noCommandMatches", { value1: query.trim() })
                  : i18n.t("shell:globalCommandPalette.noCommandsAvailableInThisContext")}
              </p>
              <p className={sx(commandPaletteStyles.emptyHint)}>
                {query.trim()
                  ? i18n.t("shell:globalCommandPalette.tryAnActionDestinationTaskWorkspaceOr")
                  : i18n.t("shell:globalCommandPalette.openARepositoryOrTaskToMake")}
              </p>
            </CommandEmpty>
          ) : null}
          {leafSuggestions.length > 0 ? (
            <CommandGroup
              heading={i18n.t("shell:commandPaletteLeaves.section")}
              className={sx(commandPaletteStyles.group)}
            >
              {leafSuggestions.map((leaf) =>
                renderAction(leaf, { recordRecent: false }),
              )}
            </CommandGroup>
          ) : null}
          {taskScope === "all"
            ? renderTaskSearchGroup({
                search: taskSearch,
                query,
                onOpen: (result) => {
                  args.onOpenChange(false);
                  openTaskSearchResult(result);
                },
              })
            : null}
          {visibleSections.map((section) => (
            <CommandGroup
              key={section.key}
              heading={section.title}
              className={sx(commandPaletteStyles.group)}
            >
              {section.items.map((action) =>
                renderAction(action, { recordRecent: true }),
              )}
            </CommandGroup>
          ))}
          {renderContentSearchGroup({ search: contentSearch, query, onOpen: (result) => {
            args.onOpenChange(false);
            openContentSearchResult(result, query);
          } })}
        </CommandList>
        <div className={sx(commandPaletteStyles.footer)}>
          <span className={sx(commandPaletteStyles.footerGroup)}>
            <span className={sx(commandPaletteStyles.footerHint)}>
              <ArrowUpDown
                className={sx(commandPaletteStyles.footerIcon)}
                aria-hidden="true"
              />
              {i18n.t("shell:globalCommandPalette.navigate")}
            </span>
            <span className={sx(commandPaletteStyles.footerHint)}>
              <CornerDownLeft
                className={sx(commandPaletteStyles.footerIcon)}
                aria-hidden="true"
              />
              {i18n.t("shell:globalCommandPalette.run")}
            </span>
          </span>
          <span className={sx(commandPaletteStyles.footerGroupTight)}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              xstyle={commandPaletteStyles.pinButton}
              disabled={!selectedActionCanBePinned}
              onClick={toggleSelectedActionPin}
              aria-keyshortcuts="Alt+P"
              aria-label={
                selectedAction
                  ? `${selectedActionIsPinned ? i18n.t("shell:globalCommandPalette.unpin") : i18n.t("shell:globalCommandPalette.pin")} ${selectedAction.title}`
                  : i18n.t("shell:globalCommandPalette.pinSelectedCommand")
              }
              title={
                selectedAction?.customizable === false
                  ? i18n.t("shell:globalCommandPalette.contextGeneratedCommandsCannotBePinned")
                  : selectedAction
                    ? i18n.t("shell:globalCommandPalette.selectedCommandAltP", { value1: selectedActionIsPinned ? i18n.t("shell:globalCommandPalette.unpin") : i18n.t("shell:globalCommandPalette.pin") })
                    : i18n.t("shell:globalCommandPalette.selectACommandToPinIt")
              }
            >
              {selectedActionIsPinned ? (
                <PinOff
                  className={sx(commandPaletteStyles.footerIcon)}
                  aria-hidden="true"
                />
              ) : (
                <Pin
                  className={sx(commandPaletteStyles.footerIcon)}
                  aria-hidden="true"
                />
              )}
              <span className={sx(commandPaletteStyles.pinLabel)}>
                {selectedActionIsPinned ? i18n.t("shell:globalCommandPalette.unpin") : i18n.t("shell:globalCommandPalette.pin")}
              </span>
              <Kbd aria-hidden="true">Alt+P</Kbd>
            </Button>
            <span
              className={sx(commandPaletteStyles.resultCount)}
              role="status"
              aria-live="polite"
              aria-atomic="true"
            >
              {query.trim()
                ? i18n.t("shell:globalCommandPalette.result", { count: resultCount })
                : i18n.t("shell:globalCommandPalette.available", { value1: actionCount })}
            </span>
          </span>
        </div>
        <VisuallyHidden role="status" aria-live="polite">
          {pinAnnouncement}
        </VisuallyHidden>
      </Command>
    </CommandDialog>
  );
}
