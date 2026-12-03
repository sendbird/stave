import { describe, expect, test } from "bun:test";
import { Bot, LayoutGrid, MessageSquarePlus, MessagesSquare, Rocket } from "lucide-react";
import {
  assignAppShortcutKey,
  normalizeAppShortcutKeys,
} from "@/lib/app-shortcuts";
import {
  buildCommandPaletteGroups,
  listCommandPaletteActions,
  recordRecentCommandPaletteAction,
  registerCommandPaletteContributor,
  searchCommandPaletteGroups,
  toggleCommandPalettePinnedAction,
  type CommandPaletteRuntimeContext,
} from "@/components/layout/command-palette-registry";
import { AGENTS_APP_SURFACE, WORKSPACE_APP_SURFACE } from "@/store/app-surface";
import { useAppStore } from "@/store/app.store";
import { useAgentsViewStore } from "@/store/agents-view-store";

function createContext(
  overrides: Partial<CommandPaletteRuntimeContext> = {},
): CommandPaletteRuntimeContext {
  return {
    activeEditorTabId: "editor-1",
    activeTaskId: "task-1",
    activeWorkspaceBranch: "feature/command-palette",
    activeWorkspaceIsDefault: false,
    activeWorkspacePrStatus: "no_pr",
    appShortcutKeys: normalizeAppShortcutKeys(),
    hasActiveTurn: true,
    layout: {
      sidebarOverlayTab: "explorer",
      sidebarOverlayVisible: false,
      workspaceSidebarCollapsed: false,
    },
    modifierLabel: "Cmd",
    preferences: {
      hiddenIds: [],
      pinnedIds: [],
      recentIds: [],
      showRecent: true,
    },
    repositoryPath: "/tmp/stave",
    repositories: [
      {
        isCurrent: true,
        repositoryName: "Stave",
        repositoryPath: "/tmp/stave",
      },
    ],
    tasks: [
      {
        id: "task-1",
        isActive: true,
        isResponding: true,
        provider: "codex",
        title: "Implement command palette",
      },
      {
        id: "task-2",
        isActive: false,
        isResponding: false,
        provider: "claude-code",
        title: "Review shell shortcuts",
      },
    ],
    workspacePath: "/tmp/stave/.stave/workspaces/main",
    workspaces: [
      {
        id: "ws-main",
        isActive: true,
        isDefault: true,
        name: "Default Workspace",
        branch: "main",
        path: "/tmp/stave/.stave/workspaces/main",
      },
      {
        id: "ws-feature",
        isActive: false,
        isDefault: false,
        name: "feature/command-palette",
        branch: "feature/command-palette",
        path: "/tmp/stave/.stave/workspaces/feature-command-palette",
      },
    ],
    commands: {
      clearTaskSelection: () => {},
      createPullRequest: () => {},
      createTask: () => {},
      continueWorkspace: () => {},
      focusFileSearch: () => {},
      openExplorerSearch: () => {},
      openLatestCompletedTurnTask: async () => {},
      openLens: () => {},
      openGitGraph: () => {},
      openKickoff: () => {},
      openInGhostty: async () => {},
      openInTerminal: async () => {},
      openInVSCode: async () => {},
      openFleetView: () => {},
      openAutomationCenter: () => {},
      openAgents: () => {},
      openAgentPerformance: () => {},
      openUsage: () => {},
      openIssues: () => {},
      refreshTrackerIssues: async () => {},
      openKeyboardShortcuts: () => {},
      openRepository: async () => {},
      openSettings: () => {},
      refreshRepositoryFiles: async () => {},
      refreshWorkspaces: async () => {},
      revealInFileManager: async () => {},
      saveActiveEditor: async () => {},
      selectTask: () => {},
      setTaskProvider: () => {},
      startCompareRun: () => {},
      splitActivePanel: () => {},
      showOverlayTab: () => {},
      stopActiveTurn: () => {},
      toggleTaskReview: () => {},
      askSideQuestion: () => {},
      switchWorkspace: async () => {},
      toggleChangesPanel: () => {},
      toggleEditor: () => {},
      toggleInformationPanel: () => {},
      toggleTerminal: () => {},
      toggleWorkspaceSidebar: () => {},
    },
    ...overrides,
  };
}

describe("command palette registry", () => {
  test("Accounts commands open Settings > Accounts at the right target", () => {
    const calls: unknown[] = [];
    const context = createContext({ repositoryPath: null });
    context.commands.openSettings = (options) => { calls.push(options); };
    const actions = buildCommandPaletteGroups(context).flatMap((group) => group.items);
    for (const id of ["settings.open.accounts", "settings.accounts.add", "settings.accounts.addApiConnection"]) {
      actions.find((item) => item.id === id)?.run();
    }
    expect(calls).toEqual([
      { section: "accounts" },
      { section: "accounts", focus: "claude-code-add" },
      { section: "accounts", focus: "api-connection-new" },
    ]);
    for (const [query, id] of [["accounts", "settings.open.accounts"], ["add account", "settings.accounts.add"], ["gateway", "settings.accounts.addApiConnection"]] as const) {
      const matches = searchCommandPaletteGroups({ groups: buildCommandPaletteGroups(context), query });
      expect(matches.flatMap((group) => group.items).some((item) => item.id === id)).toBe(true);
    }
  });

  test("AI usage is searchable without a repository and opens the usage screen", () => {
    let opened = false;
    const context = createContext({ repositoryPath: null });
    context.commands.openUsage = () => { opened = true; };
    const groups = buildCommandPaletteGroups(context);
    const action = groups.flatMap((group) => group.items).find((item) => item.id === "navigation.usage");
    expect(action).toBeDefined();
    action?.run();
    expect(opened).toBe(true);
    for (const query of ["usage", "quota", "tokens"]) {
      const matches = searchCommandPaletteGroups({ groups, query });
      expect(matches.flatMap((group) => group.items).some((item) => item.id === "navigation.usage")).toBe(true);
    }
  });

  test("Open agent performance opens Agents on its Performance tab", () => {
    useAppStore.setState({ activeAppSurface: WORKSPACE_APP_SURFACE });
    useAgentsViewStore.setState({ activeTab: "standards" });
    const context = createContext({ repositoryPath: null });
    context.commands.openAgentPerformance = () => useAppStore.getState().openAgentPerformance();
    const groups = buildCommandPaletteGroups(context);
    const action = groups.flatMap((group) => group.items).find((item) => item.id === "navigation.results");
    expect(action).toBeDefined();
    action?.run();
    expect(useAppStore.getState().activeAppSurface).toBe(AGENTS_APP_SURFACE);
    expect(useAgentsViewStore.getState().activeTab).toBe("performance");
    for (const query of ["agent performance", "performance", "outcomes"]) {
      const matches = searchCommandPaletteGroups({ groups, query });
      expect(matches.flatMap((group) => group.items).some((item) => item.id === "navigation.results")).toBe(true);
    }
    useAppStore.setState({ activeAppSurface: WORKSPACE_APP_SURFACE });
    useAgentsViewStore.setState({ activeTab: "agents" });
  });

  test("exposes the Tasks commands without colliding with an existing binding", () => {
    const context = createContext();
    const actions = buildCommandPaletteGroups(context).flatMap(
      (group) => group.items,
    );

    const openIssues = actions.find((item) => item.id === "navigation.issues");
    expect(openIssues?.title).toBe("Open Issues");
    expect(openIssues?.shortcut).toBe("Cmd+K T");

    expect(actions.some((item) => item.id === "tracker.refresh-issues")).toBe(
      true,
    );

    // Ids are unique and the chord is owned by exactly one command.
    const ids = actions.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(actions.filter((item) => item.shortcut === "Cmd+K T")).toHaveLength(
      1,
    );
  });

  test("builds grouped core and dynamic actions", () => {
    const groups = buildCommandPaletteGroups(createContext());
    const actions = groups.flatMap((group) => group.items);

    expect(
      actions.some((item) => item.id === "navigation.quick-open-file"),
    ).toBe(true);
    expect(
      actions.some(
        (item) => item.id === "navigation.home" && item.shortcut === "Cmd+K H",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) => item.id === "navigation.latest-completed-turn-task",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) =>
          item.id === "navigation.fleet-view" && item.shortcut === "Cmd+K F",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) =>
          item.id === "view.open-git-graph" &&
          item.title === "Open commit graph",
      ),
    ).toBe(true);
    expect(actions.some((item) => item.id === "task.select.task-2")).toBe(true);
    expect(
      actions.some((item) => item.id === "workspace.select.ws-feature"),
    ).toBe(true);
    expect(actions.some((item) => item.id === "task.create-pr")).toBe(true);
    expect(actions.some((item) => item.id === "task.stop-active-turn")).toBe(
      true,
    );
    expect(actions.some((item) => item.id === "task.compare-providers")).toBe(
      true,
    );
    expect(actions.find((item) => item.id === "workspace.kickoff")?.icon).toBe(
      Rocket,
    );
    // One icon, one destination: the grid is Fleet View, the robot is Agents,
    // and tasks have their own icon.
    const fleet = actions.find((item) => item.id === "navigation.fleet-view");
    expect(fleet?.icon).toBe(LayoutGrid);
    expect(fleet?.keywords).not.toContain("agents");
    expect(actions.find((item) => item.id === "navigation.agents")?.icon).toBe(Bot);
    expect(actions.find((item) => item.id === "task.new")?.icon).toBe(MessageSquarePlus);
    expect(actions.find((item) => item.id === "task.select.task-2")?.icon).toBe(MessagesSquare);
    expect(
      actions.filter((item) => item.icon === LayoutGrid).map((item) => item.id),
    ).toEqual(["navigation.fleet-view"]);
    expect(actions.find((item) => item.id === "view.show-scripts")?.title).toBe(
      "Show Workspace Tools",
    );
    expect(actions.some((item) => item.id === "provider.set.codex")).toBe(true);
    expect(actions.some((item) => item.id === "view.show-information")).toBe(
      true,
    );
    expect(
      actions.some(
        (item) =>
          item.id === "view.show-explorer" && item.shortcut === "Cmd+K E",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) =>
          item.id === "view.search-in-files" && item.shortcut === "Cmd+Shift+F",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) =>
          item.id === "view.toggle-workspace-sidebar" &&
          item.shortcut === "Cmd+K B",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) =>
          item.id === "view.toggle-changes-panel" &&
          item.shortcut === "Cmd+K C",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) =>
          item.id === "view.show-information" && item.shortcut === "Cmd+K I",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) =>
          item.id === "view.toggle-editor" && item.shortcut === "Cmd+K \\",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) =>
          item.id === "view.toggle-terminal" && item.shortcut === "Cmd+K `",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) =>
          item.id === "view.show-scripts" && item.shortcut === "Cmd+K S",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) => item.id === "view.show-lens" && item.shortcut === "Cmd+K L",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) =>
          item.id === "view.split-pane-right" && item.shortcut === "Cmd+\\",
      ),
    ).toBe(true);
    expect(
      actions.some(
        (item) =>
          item.id === "view.split-pane-down" &&
          item.shortcut === "Cmd+Shift+\\",
      ),
    ).toBe(true);
  });

  test("hides Commit graph without an active workspace", () => {
    const actions = listCommandPaletteActions(
      createContext({
        workspaces: createContext().workspaces.map((workspace) => ({
          ...workspace,
          isActive: false,
        })),
      }),
    );

    expect(actions.some((item) => item.id === "view.open-git-graph")).toBe(
      false,
    );
  });

  test("hides compare until a task is active", () => {
    const groups = buildCommandPaletteGroups(
      createContext({ activeTaskId: "" }),
    );
    const task = groups.find((group) => group.key === "task");

    expect(
      task?.items.some((item) => item.id === "task.compare-providers"),
    ).toBe(false);
  });

  test("offers Review for the active task, named for the way back while Review shows", () => {
    const calls: string[] = [];
    const context = createContext();
    context.commands.toggleTaskReview = () => { calls.push("toggle"); };
    const find = (groups: ReturnType<typeof buildCommandPaletteGroups>) =>
      groups.flatMap((group) => group.items).find((item) => item.id === "task.toggle-review");

    const open = find(buildCommandPaletteGroups(context));
    expect(open?.title).toBe("Open Review");
    expect(open?.shortcut).toBe("Cmd+Alt+R");
    open?.run();
    expect(calls).toEqual(["toggle"]);

    expect(find(buildCommandPaletteGroups(createContext({ activeTaskSurfaceMode: "review" })))?.title).toBe("Back to conversation");
    expect(find(buildCommandPaletteGroups(createContext({ activeTaskId: "" })))).toBeUndefined();
  });

  test("offers a side question for Claude and Codex tasks, with the chord's own key", () => {
    const calls: string[] = [];
    const context = createContext({
      appShortcutKeys: assignAppShortcutKey({
        actionId: "view.side-question",
        shortcutKeys: normalizeAppShortcutKeys(),
        nextKey: "y",
      }),
    });
    context.commands.askSideQuestion = () => { calls.push("ask"); };
    const items = buildCommandPaletteGroups(context).flatMap((group) => group.items);
    const ask = items.find((item) => item.id === "view.side-question");
    expect(ask?.title).toBe("Ask a side question");
    expect(ask?.shortcut).toBe("Cmd+K Y");
    ask?.run();
    expect(calls).toEqual(["ask"]);

    // A task on another provider has no read-only path to answer it.
    const cursorTask = createContext({
      tasks: [{ id: "task-1", isActive: true, isResponding: false, provider: "cursor", title: "Cursor task" }],
    });
    expect(buildCommandPaletteGroups(cursorTask).flatMap((group) => group.items).some((item) => item.id === "view.side-question")).toBe(false);
    expect(buildCommandPaletteGroups(createContext({ activeTaskId: "" })).flatMap((group) => group.items).some((item) => item.id === "view.side-question")).toBe(false);
  });

  test("uses customized shell chord labels for panel actions", () => {
    const groups = buildCommandPaletteGroups(
      createContext({
        appShortcutKeys: assignAppShortcutKey({
          actionId: "view.show-explorer",
          shortcutKeys: normalizeAppShortcutKeys(),
          nextKey: "x",
        }),
      }),
    );
    const view = groups.find((group) => group.key === "view");

    expect(
      view?.items.some(
        (item) =>
          item.id === "view.show-explorer" && item.shortcut === "Cmd+K X",
      ),
    ).toBe(true);
  });

  test("shows continue workspace only for completed PR branches", () => {
    const groups = buildCommandPaletteGroups(
      createContext({
        activeWorkspacePrStatus: "merged",
      }),
    );
    const actions = groups.flatMap((group) => group.items);

    expect(actions.some((item) => item.id === "task.continue-workspace")).toBe(
      true,
    );
    expect(actions.some((item) => item.id === "task.create-pr")).toBe(false);
  });

  test("hides workspace kickoff without a project", () => {
    const groups = buildCommandPaletteGroups(
      createContext({ repositoryPath: null }),
    );

    expect(
      groups.some((group) =>
        group.items.some((item) => item.id === "workspace.kickoff"),
      ),
    ).toBe(false);
  });

  test("applies pinned, hidden, and recent preferences in presentation order", () => {
    const groups = buildCommandPaletteGroups(
      createContext({
        activeEditorTabId: null,
        activeWorkspaceIsDefault: true,
        hasActiveTurn: false,
        preferences: {
          hiddenIds: ["workspace.refresh-workspaces"],
          pinnedIds: ["settings.open.command-palette"],
          recentIds: ["settings.open", "settings.open.command-palette"],
          showRecent: true,
        },
      }),
    );

    expect(groups[0]?.key).toBe("pinned");
    expect(groups[0]?.items.map((item) => item.id)).toEqual([
      "settings.open.command-palette",
    ]);
    expect(groups[1]?.key).toBe("suggested");
    const recent = groups.find((group) => group.key === "recent");
    expect(recent?.items.map((item) => item.id)).toEqual(["settings.open"]);
    expect(
      groups.some((group) =>
        group.items.some((item) => item.id === "workspace.refresh-workspaces"),
      ),
    ).toBe(false);
  });

  test("ranks current work first without dropping or duplicating commands", () => {
    const context = createContext();
    const groups = buildCommandPaletteGroups(context);
    const suggested = groups.find((group) => group.key === "suggested");
    const presentedIds = groups.flatMap((group) =>
      group.items.map((item) => item.id),
    );
    const availableIds = listCommandPaletteActions(context).map(
      (action) => action.id,
    );

    expect(suggested?.items.slice(0, 3).map((item) => item.id)).toEqual([
      "task.stop-active-turn",
      "task.save-file",
      "task.create-pr",
    ]);
    expect(suggested?.items[0]?.contextLabel).toBe("Running now");
    expect(new Set(presentedIds).size).toBe(presentedIds.length);
    expect([...presentedIds].sort()).toEqual([...availableIds].sort());
  });

  test("uses recency to break equal contextual relevance", () => {
    const groups = buildCommandPaletteGroups(
      createContext({
        activeEditorTabId: null,
        activeWorkspaceIsDefault: true,
        hasActiveTurn: false,
        preferences: {
          hiddenIds: [],
          pinnedIds: [],
          recentIds: ["view.show-information", "task.compare-providers"],
          showRecent: true,
        },
      }),
    );
    const suggested = groups.find((group) => group.key === "suggested");
    const infoIndex =
      suggested?.items.findIndex(
        (item) => item.id === "view.show-information",
      ) ?? -1;
    const compareIndex =
      suggested?.items.findIndex(
        (item) => item.id === "task.compare-providers",
      ) ?? -1;

    expect(infoIndex).toBeGreaterThanOrEqual(0);
    expect(compareIndex).toBeGreaterThanOrEqual(0);
    expect(infoIndex).toBeLessThan(compareIndex);
  });

  test("searches and scores within the pinned-context-recent hierarchy", () => {
    const groups = buildCommandPaletteGroups(
      createContext({
        preferences: {
          hiddenIds: [],
          pinnedIds: ["settings.open"],
          recentIds: ["settings.open.providers"],
          showRecent: true,
        },
      }),
    );
    const results = searchCommandPaletteGroups({
      groups,
      query: "settings",
    });

    expect(results.map((group) => group.key)).toEqual([
      "pinned",
      "recent",
      "settings",
    ]);
    expect(results[0]?.items[0]?.id).toBe("settings.open");
    expect(results[1]?.items[0]?.id).toBe("settings.open.providers");

    expect(
      searchCommandPaletteGroups({ groups, query: "" })
        .flatMap((group) => group.items)
        .map((item) => item.id),
    ).toEqual(groups.flatMap((group) => group.items).map((item) => item.id));
  });

  test("pins newest commands first and restores hidden commands", () => {
    const pinned = toggleCommandPalettePinnedAction({
      commandId: "settings.open",
      hiddenIds: ["settings.open", "task.new"],
      pinnedIds: ["view.toggle-terminal"],
    });
    expect(pinned).toEqual({
      isPinned: true,
      hiddenIds: ["task.new"],
      pinnedIds: ["settings.open", "view.toggle-terminal"],
    });

    expect(
      toggleCommandPalettePinnedAction({
        commandId: "settings.open",
        hiddenIds: pinned.hiddenIds,
        pinnedIds: pinned.pinnedIds,
      }),
    ).toEqual({
      isPinned: false,
      hiddenIds: ["task.new"],
      pinnedIds: ["view.toggle-terminal"],
    });
  });

  test("records recent commands with de-dupe and size limit", () => {
    const recent = recordRecentCommandPaletteAction({
      commandId: "settings.open.command-palette",
      recentIds: [
        "task.save-file",
        "workspace.refresh-files",
        "task.new",
        "settings.open",
        "view.toggle-editor",
        "view.toggle-terminal",
        "provider.set.codex",
        "navigation.quick-open-file",
      ],
    });

    expect(recent).toEqual([
      "settings.open.command-palette",
      "task.save-file",
      "workspace.refresh-files",
      "task.new",
      "settings.open",
      "view.toggle-editor",
      "view.toggle-terminal",
      "provider.set.codex",
    ]);
  });

  test("registers and removes contributed commands", () => {
    const dispose = registerCommandPaletteContributor(() => [
      {
        id: "contrib.test",
        title: "Injected Test Command",
        group: "settings",
        run: () => {},
      },
    ]);

    try {
      const withContributor = buildCommandPaletteGroups(createContext());
      expect(
        withContributor.some((group) =>
          group.items.some((item) => item.id === "contrib.test"),
        ),
      ).toBe(true);
    } finally {
      dispose();
    }

    const withoutContributor = buildCommandPaletteGroups(createContext());
    expect(
      withoutContributor.some((group) =>
        group.items.some((item) => item.id === "contrib.test"),
      ),
    ).toBe(false);
  });
});


test("discovery commands remain available without developer mode", () => {
  const context = createContext();
  const actions = buildCommandPaletteGroups(context).flatMap((group) => group.items);
  for (const id of ["navigation.resources", "navigation.secret-requests", "navigation.pr-check-back", "workspaces.cleanup", "navigation.fleet-view", "navigation.agents", "navigation.results", "task.compare-providers"]) {
    const action = actions.find((item) => item.id === id);
    expect(action, id).toBeDefined();
    expect(action?.subtitle, id).toBeTruthy();
  }
});

test("tidy finished workspaces acts on the open project and is found by tidy, clean and 정리", () => {
  const groups = buildCommandPaletteGroups(createContext());
  const tidy = groups.flatMap((group) => group.items).find((item) => item.id === "workspaces.tidy");
  expect(tidy?.title).toBe("Tidy finished workspaces");
  for (const query of ["tidy", "clean", "정리"]) {
    expect(searchCommandPaletteGroups({ groups, query }).flatMap((group) => group.items).map((item) => item.id), query).toContain("workspaces.tidy");
  }
  // Without an open project there is nothing to tidy.
  expect(buildCommandPaletteGroups(createContext({ repositoryPath: null })).flatMap((group) => group.items).some((item) => item.id === "workspaces.tidy")).toBe(false);
});
