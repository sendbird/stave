import { bridgePrMatches, bridgeRows } from "@/lib/bridge/bridge-rows";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createBridgeTaskRowsSelector,
  BridgeTaskTableView,
  summarizeBridgeTaskTableLoad,
} from "@/components/layout/BridgeTaskTable";
import { applyAppLocale } from "@/i18n";
import type { BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import { bridgeSearchMatches, normalizeBridgeSearchQuery } from "@/lib/bridge/card-task-rows";
import {
  buildBridgeTaskRows,
  bridgeTaskRowSearchText,
  BRIDGE_TABLE_FILTER_OPTIONS,
  isTableOnlyFilter,
  matchesBridgeTaskTableFilter,
  type BridgeTaskRow,
  type BridgeTaskTableFilter,
  type BridgeTaskTableWorkspace,
} from "@/lib/bridge/task-rows";
import type { ProviderTurnActivitySnapshot } from "@/lib/providers/turn-status";
import { createWorkGraph } from "@/lib/work-graph/work-graph-reducer";
import { normalizeBridgeBoardLayout } from "@/store/app-settings";
import { createAppStorePersistenceOptions } from "@/store/app-store-persistence";
import type { AppState } from "@/store/app-store.types";
import { useAppStore } from "@/store/app.store";
import {
  requestBridgeWorkspaceShell,
  resetBridgeWorkspaceShells,
  retryBridgeWorkspaceShells,
  useBridgeWorkspaceShellsStore,
} from "@/store/bridge-workspace-shells-store";
import type { WorkspaceShellSummary } from "@/lib/db/workspaces.db";
import type { Task } from "@/types/chat";

const NOW = Date.parse("2026-10-22T02:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

function task(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id, title: id, provider: "codex", updatedAt: minutesAgo(1), unread: false, archivedAt: null,
    controlMode: "interactive", controlOwner: "stave", ...overrides,
  } as Task;
}

function activity(turnId: string, stalled: boolean): ProviderTurnActivitySnapshot {
  return {
    turnId, providerId: "codex", startedAt: NOW - 20 * 60_000, lastEventAt: NOW - 12 * 60_000,
    stalledAt: stalled ? NOW - 7 * 60_000 : null, pendingInteraction: null, workItemsById: {}, orderedWorkItemIds: [],
    workGraph: createWorkGraph({ turnId, providerId: "codex", startedAt: NOW - 20 * 60_000 }),
  };
}

function need(workspaceId: string, taskId: string, kind: BridgeAttentionItem["kind"], waitedMinutes?: number): BridgeAttentionItem {
  return {
    id: `${kind}:${workspaceId}:${taskId}`, kind, priority: kind === "approval" ? 1 : 2,
    repositoryPath: "/tmp/project", repositoryName: "project", workspaceId, workspaceName: workspaceId, taskId,
    createdAt: minutesAgo(1), source: "live",
    ...(waitedMinutes === undefined ? {} : { waitingSince: minutesAgo(waitedMinutes) }),
  } as BridgeAttentionItem;
}

function workspace(id: string, overrides: Partial<BridgeTaskTableWorkspace>): BridgeTaskTableWorkspace {
  return {
    repositoryPath: "/tmp/project", repositoryName: "project", workspaceId: id, workspaceName: id,
    isActive: false, lastActiveAt: minutesAgo(5), hasAttentionItems: false, session: null, storedTasks: null, ...overrides,
  };
}

/** The open workspace, one loaded by another surface, and one nobody opened. */
function fixture() {
  const workspaces = [
    workspace("ws-open", {
      isActive: true, hasAttentionItems: true,
      session: {
        tasks: [task("approve-new"), task("running"), task("idle", { updatedAt: minutesAgo(30) }), task("closed-tab")],
        messagesByTask: {
          "approve-new": [{
            id: "m-approve", role: "assistant", model: "gpt-5.5", providerId: "codex", content: "", turnId: "turn-approve",
            parts: [{ type: "approval", toolName: "Bash", description: "Publish", requestId: "approval-new", state: "approval-requested" }],
          }] as never,
        },
        activeTurnIdsByTask: { "approve-new": "turn-approve", running: "turn-running" },
        openTaskTabIds: ["approve-new", "running", "idle"],
      },
    }),
    workspace("ws-cached", {
      hasAttentionItems: true, workspaceBranch: "feature/quiet-index",
      session: {
        tasks: [task("quiet"), task("archived", { archivedAt: minutesAgo(5) })],
        messagesByTask: {},
        activeTurnIdsByTask: { quiet: "turn-quiet" },
        openTaskTabIds: null,
      },
    }),
    workspace("ws-cold", {
      hasAttentionItems: true,
      storedTasks: [task("approve-old"), task("delegated", { parentTaskId: "approve-old" })],
    }),
    // Untouched for a month and asking for nothing.
    workspace("ws-dormant", { lastActiveAt: null, storedTasks: [task("forgotten", { updatedAt: minutesAgo(30 * 24 * 60) })] }),
  ];
  const attentionItems = [
    need("ws-open", "approve-new", "approval", 3),
    need("ws-cached", "quiet", "turn-stalled", 12),
    need("ws-cold", "approve-old", "approval", 45),
    // A lesser item on the same task never replaces the most urgent one.
    need("ws-cold", "approve-old", "result-ready", 1),
  ];
  return buildBridgeTaskRows({
    workspaces,
    attentionItems,
    providerTurnActivityByTask: { running: activity("turn-running", false), quiet: activity("turn-quiet", true) },
    nowMs: NOW,
  });
}

const ids = (rows: readonly BridgeTaskRow[]) => rows.map((row) => row.task.id);

describe("one row per open task across every workspace", () => {
  test("unanswered approvals lead, then quiet work stays in progress", () => {
    const rows = fixture();
    expect(ids(rows)).toEqual(["approve-old", "approve-new", "quiet", "running", "idle", "forgotten"]);
    expect(rows.map((row) => row.rank.lane)).toEqual([
      "action-required", "action-required", "in-progress", "in-progress", "idle", "idle",
    ]);
  });

  test("a workspace nobody opened shows its stored tasks with an unknown state and its need", () => {
    const old = fixture()[0]!;
    expect(old).toMatchObject({ workspaceId: "ws-cold", status: "unknown", activeTurnId: null });
    expect(old.need?.kind).toBe("approval");
    expect(old.waitingSince).toBe(minutesAgo(45));
  });

  test("a workspace is live, recent or dormant exactly as its card decides", () => {
    const activityById = Object.fromEntries(fixture().map((row) => [row.workspaceId, row.workspaceActivity]));
    expect(activityById).toEqual({ "ws-open": "live", "ws-cached": "live", "ws-cold": "recent", "ws-dormant": "dormant" });
  });

  test("live state comes from the session; a turn's activity counts only for its own turn", () => {
    const byId = new Map(fixture().map((row) => [row.task.id, row]));
    expect(byId.get("quiet")).toMatchObject({ status: "stalled", activeTurnId: "turn-quiet" });
    expect(byId.get("running")).toMatchObject({ status: "running" });
    expect(byId.get("running")!.activeTurnId).toBe("turn-running");
    expect(byId.get("idle")).toMatchObject({ status: "idle", need: null, waitingSince: null });
    expect(byId.get("approve-new")).toMatchObject({ status: "waiting-approval" });
    // Closed tabs, archived and delegated tasks are not open tasks.
    expect(byId.has("closed-tab") || byId.has("archived") || byId.has("delegated")).toBe(false);
  });

  test("100 tasks in 30 workspaces: the oldest approval is first and Stalled finds every quiet turn", () => {
    const workspaces: BridgeTaskTableWorkspace[] = [];
    const attentionItems: BridgeAttentionItem[] = [];
    const providerTurnActivityByTask: Record<string, ProviderTurnActivitySnapshot> = {};
    let count = 0;
    for (let index = 0; index < 30; index += 1) {
      const workspaceId = `ws-${index}`;
      const tasks = Array.from({ length: index < 10 ? 4 : 3 }, (_, slot) => task(`task-${index}-${slot}`));
      count += tasks.length;
      const live = index % 3 === 0;
      const activeTurnIdsByTask: Record<string, string> = {};
      if (live) {
        const quiet = tasks[0]!.id;
        activeTurnIdsByTask[quiet] = `turn-${quiet}`;
        providerTurnActivityByTask[quiet] = activity(`turn-${quiet}`, index % 6 === 0);
      }
      if (index % 4 === 1) attentionItems.push(need(workspaceId, tasks[1]!.id, "approval", 10 + index));
      workspaces.push(workspace(workspaceId, live
        ? { session: { tasks, messagesByTask: {}, activeTurnIdsByTask, openTaskTabIds: null } }
        : { storedTasks: tasks, hasAttentionItems: index % 4 === 1 }));
    }
    expect(count).toBe(100);
    const rows = buildBridgeTaskRows({ workspaces, attentionItems, providerTurnActivityByTask, nowMs: NOW });
    expect(rows).toHaveLength(100);
    // ws-29 raised its approval 39 minutes ago, the longest wait.
    expect(rows[0]!.task.id).toBe("task-29-1");
    const stalled = rows.filter((row) => matchesBridgeTaskTableFilter(row, "stalled"));
    expect(ids(stalled).sort()).toEqual(["task-0-0", "task-12-0", "task-18-0", "task-24-0", "task-6-0"]);
    expect(rows.filter((row) => matchesBridgeTaskTableFilter(row, "needs-answer"))).toHaveLength(8);
  });
});

describe("table filters", () => {
  const rows = fixture();
  const shown = (filter: BridgeTaskTableFilter) => ids(rows.filter((row) => matchesBridgeTaskTableFilter(row, filter)));

  test("the board's chips plus Needs answer and Stalled", () => {
    expect(BRIDGE_TABLE_FILTER_OPTIONS.map((option) => option.value)).toEqual([
      "active", "running", "blocked", "all", "needs-answer", "stalled",
    ]);
    expect(isTableOnlyFilter("stalled") && isTableOnlyFilter("needs-answer")).toBe(true);
    expect(isTableOnlyFilter("blocked")).toBe(false);
  });

  test("each chip keeps exactly its rows", () => {
    expect(shown("all")).toEqual(ids(rows));
    expect(shown("active")).toEqual(["approve-old", "approve-new", "quiet", "running", "idle"]);
    // Waiting for the user is not active execution; quiet work is still running.
    expect(shown("running")).toEqual(["quiet", "running"]);
    expect(shown("blocked")).toEqual(["approve-old", "approve-new"]);
    expect(shown("needs-answer")).toEqual(["approve-old", "approve-new"]);
    expect(shown("stalled")).toEqual(["quiet"]);
  });

  test("the search finds a task by its title, workspace, branch or repository", () => {
    const find = (query: string) =>
      ids(rows.filter((row) => bridgeSearchMatches(bridgeTaskRowSearchText(row), normalizeBridgeSearchQuery(query))));
    expect(find("quiet-index")).toEqual(["quiet"]);
    expect(find("ws-cold")).toEqual(["approve-old"]);
    expect(find("approve")).toEqual(["approve-old", "approve-new"]);
    expect(find("project")).toEqual(ids(rows));
  });
});

describe("the table", () => {
  afterEach(() => applyAppLocale("en"));
  const render = (rows: readonly BridgeTaskRow[]) =>
    renderToStaticMarkup(createElement(BridgeTaskTableView, { rows, nowMs: NOW, onOpenTask: () => {} }));

  test("bounds initial markup for two thousand logical task rows", () => {
    const template = fixture()[0]!;
    const rows = Array.from({ length: 2000 }, (_, index) => ({
      ...template, key: `scale-${index}`, task: { ...template.task, id: `scale-${index}` },
    }));
    const html = render(rows);
    const mounted = html.match(/data-bridge-task-table-row=/g) ?? [];
    expect(mounted.length).toBeGreaterThan(0);
    expect(mounted.length).toBeLessThan(66);
    expect(html).toContain('aria-rowcount="2001"');
    // The header row is 1 and body rows follow it, each index once.
    const indexes = [...html.matchAll(/aria-rowindex="(\d+)"/g)].map((match) => Number(match[1]));
    expect(indexes[0]).toBe(1);
    expect(indexes[1]).toBe(2);
    expect(new Set(indexes).size).toBe(indexes.length);
  });

  test("names each column, the state, the need and how long it has waited", () => {
    const html = render(fixture());
    for (const column of ["Task", "Workspace", "State", "Needs", "Waiting", "Activity"]) {
      // Each header is a sort button: the label is its text, the direction an icon beside it.
      expect(html).toContain(`>${column}</span>`);
    }
    expect(html.match(/data-bridge-task-table-row=/g)).toHaveLength(6);
    expect(html).toContain('aria-label="Open approve-old in ws-cold"');
    expect(html).toContain("No updates");
    expect(html).toContain(">45m<");
    // Bridge's clock ticks each minute, so a fresh wait is not counted in seconds.
    const fresh = { ...fixture()[0]!, waitingSince: new Date(NOW - 20_000).toISOString() };
    expect(render([fresh])).toContain(">Under 1m<");
  });

  test("an empty filter says so, in Korean too", () => {
    expect(render([])).toContain("No tasks match this filter.");
    applyAppLocale("ko");
    expect(render([])).toContain("이 필터에 맞는 작업이 없습니다.");
    expect(render(fixture())).toContain(">대기 시간</span>");
  });
});

describe("while a turn streams", () => {
  // The open workspace as the store holds it, with one running task.
  const running = task("running");
  const idle = task("idle");
  const stateWith = (chunk: number, stalled = false) => ({
    repositoryPath: "/tmp/project",
    activeWorkspaceId: "ws-open",
    tasks: [running, idle],
    messagesByTask: {
      running: Array.from({ length: chunk }, (_, index) => ({
        id: `m-${index}`, role: "assistant", model: "gpt-5.5", providerId: "codex", content: `chunk ${index}`,
        parts: [{ type: "text", text: `chunk ${index}` }],
      })),
      idle: [],
    },
    activeTurnIdsByTask: { running: "turn-running" },
    openTaskTabIds: ["running", "idle"],
    workspaceRuntimeCacheById: {},
    // Every event moves the snapshot; only a stall changes what a row shows.
    providerTurnActivityByTask: {
      running: { ...activity("turn-running", stalled), lastEventAt: NOW - 1_000 + chunk },
    },
    workspaceLastActiveAtById: {},
  }) as never;
  const select = () =>
    createBridgeTaskRowsSelector({
      repositories: [{ repositoryPath: "/tmp/project", repositoryName: "project", workspaces: [{ id: "ws-open", name: "open" }] }],
      nowMs: NOW,
      attentionItems: [],
      attentionItemsByWorkspaceId: {},
      shells: {},
    });

  test("a chunk that changes no row keeps the rows, and the rows' references", () => {
    const selectRows = select();
    const first = selectRows(stateWith(1));
    expect(first.map((row) => row.task.id)).toEqual(["running", "idle"]);
    expect(selectRows(stateWith(2))).toBe(first);
    expect(selectRows(stateWith(3))).toBe(first);
  });

  test("a change re-creates only the row it touched", () => {
    const selectRows = select();
    const first = selectRows(stateWith(1));
    const stalled = selectRows(stateWith(2, true));
    expect(stalled).not.toBe(first);
    const byId = (rows: readonly BridgeTaskRow[], id: string) => rows.find((row) => row.task.id === id);
    expect(byId(stalled, "running")?.status).toBe("stalled");
    expect(byId(stalled, "idle")).toBe(byId(first, "idle"));
  });
});

describe("a workspace of a repository that is not open", () => {
  // Tars runs in an execution workspace of /tmp/stave while /tmp/other is open.
  // Host turn events keep its session in this window's runtime cache.
  const running = task("tars-work");
  const select = (cache: Record<string, unknown>) =>
    createBridgeTaskRowsSelector({
      repositories: [
        { repositoryPath: "/tmp/other", repositoryName: "other", workspaces: [{ id: "ws-other", name: "other" }] },
        { repositoryPath: "/tmp/stave", repositoryName: "stave", workspaces: [{ id: "ws-tars", name: "tars" }] },
      ],
      nowMs: NOW,
      attentionItems: [],
      attentionItemsByWorkspaceId: {},
      shells: { "ws-tars": { status: "loaded", shell: { tasks: [running], openTaskTabIds: ["tars-work"] } as unknown as WorkspaceShellSummary } },
    })({
      repositoryPath: "/tmp/other",
      activeWorkspaceId: "ws-other",
      tasks: [],
      messagesByTask: {},
      activeTurnIdsByTask: {},
      openTaskTabIds: [],
      workspaceRuntimeCacheById: cache,
      providerTurnActivityByTask: { "tars-work": { ...activity("turn-tars", false), lastEventAt: NOW - 1_000 } },
      workspaceLastActiveAtById: { "ws-tars": minutesAgo(0) },
    } as never);

  test("shows the running turn its cached session holds, not an unknown state", () => {
    const rows = select({
      "ws-tars": { tasks: [running], messagesByTask: {}, activeTurnIdsByTask: { "tars-work": "turn-tars" }, openTaskTabIds: ["tars-work"] },
    });
    expect(rows.map((row) => `${row.task.id}:${row.status}`)).toEqual(["tars-work:running"]);
  });

  test("without a cached session it shows the stored task once, as unknown", () => {
    const rows = select({});
    expect(rows.map((row) => `${row.task.id}:${row.status}`)).toEqual(["tars-work:unknown"]);
  });
});

describe("workspaces whose task lists are not read", () => {
  afterEach(() => applyAppLocale("en"));
  const view = (rows: readonly BridgeTaskRow[], load: { pending: string[]; failed: string[] }) =>
    renderToStaticMarkup(createElement(BridgeTaskTableView, {
      rows, nowMs: NOW, onOpenTask: () => {}, load, onRetry: () => {},
    } as never));

  test("a failed read is an error with Retry, never an empty table", () => {
    const html = view([], { pending: [], failed: ["guide", "docs"] });
    expect(html).not.toContain("No tasks match this filter.");
    expect(html).toContain('role="alert"');
    expect(html).toContain("The tasks of 2 workspaces could not be read: guide, docs.");
    expect(html).toContain(">Retry<");
  });

  test("rows that did load stay, under a notice that the list is incomplete", () => {
    const html = view(fixture(), { pending: [], failed: ["guide"] });
    expect(html.match(/data-bridge-task-table-row=/g)).toHaveLength(6);
    expect(html).toContain("This list is incomplete");
    expect(html).toContain("The tasks of 1 workspace could not be read: guide.");
    expect(html).toContain(">Retry<");
  });

  test("reads still running are said, not shown as no tasks", () => {
    const waiting = view([], { pending: ["guide"], failed: [] });
    expect(waiting).not.toContain("No tasks match this filter.");
    expect(waiting).toContain("Reading tasks");
    const partial = view(fixture(), { pending: ["guide", "docs"], failed: [] });
    expect(partial.match(/data-bridge-task-table-row=/g)).toHaveLength(6);
    expect(partial).toContain("Reading the tasks of 2 more workspaces");
  });

  test("Korean says the same", () => {
    applyAppLocale("ko");
    expect(view([], { pending: [], failed: ["guide"] })).toContain("guide");
    expect(view([], { pending: [], failed: ["guide"] })).toContain(">다시 시도<");
  });

  test("the table knows which unopened workspaces are still reading or failed", () => {
    const load = summarizeBridgeTaskTableLoad({
      coldWorkspaces: [
        { workspaceId: "ws-a", workspaceName: "alpha" },
        { workspaceId: "ws-b", workspaceName: "beta" },
        { workspaceId: "ws-c", workspaceName: "gamma" },
        { workspaceId: "ws-d", workspaceName: "delta" },
      ],
      shells: {
        "ws-a": { status: "loading" },
        "ws-b": { status: "failed" },
        "ws-c": { status: "loaded", shell: null },
      },
    });
    expect(load).toEqual({ pending: ["alpha", "delta"], failed: ["beta"], failedWorkspaceIds: ["ws-b"] });
  });
});

describe("unopened workspaces' task lists", () => {
  beforeEach(() => resetBridgeWorkspaceShells());

  const shell = { tasks: [task("stored")], openTaskTabIds: ["stored"] } as unknown as WorkspaceShellSummary;

  test("each workspace is read once per visit, and a failed read stays failed", async () => {
    let calls = 0;
    const load = async () => {
      calls += 1;
      return shell;
    };
    requestBridgeWorkspaceShell("ws-a", load);
    requestBridgeWorkspaceShell("ws-a", load);
    await Promise.resolve();
    expect(calls).toBe(1);
    expect(useBridgeWorkspaceShellsStore.getState().byWorkspaceId["ws-a"]).toEqual({ status: "loaded", shell });

    requestBridgeWorkspaceShell("ws-b", async () => { throw new Error("db closed"); });
    await Promise.resolve();
    await Promise.resolve();
    requestBridgeWorkspaceShell("ws-b", load);
    expect(useBridgeWorkspaceShellsStore.getState().byWorkspaceId["ws-b"]).toEqual({ status: "failed" });
    expect(calls).toBe(1);
  });

  test("Retry reads a failed workspace again", async () => {
    requestBridgeWorkspaceShell("ws-b", async () => { throw new Error("db closed"); });
    await Promise.resolve();
    await Promise.resolve();
    expect(useBridgeWorkspaceShellsStore.getState().byWorkspaceId["ws-b"]).toEqual({ status: "failed" });
    retryBridgeWorkspaceShells(["ws-b"], async () => shell);
    expect(useBridgeWorkspaceShellsStore.getState().byWorkspaceId["ws-b"]).toEqual({ status: "loading" });
    await Promise.resolve();
    expect(useBridgeWorkspaceShellsStore.getState().byWorkspaceId["ws-b"]).toEqual({ status: "loaded", shell });
  });

  test("leaving Bridge forgets every read, and a read still in flight cannot land afterwards", async () => {
    let finish: (value: WorkspaceShellSummary) => void = () => {};
    requestBridgeWorkspaceShell("ws-a", () => new Promise((resolve) => { finish = resolve; }));
    resetBridgeWorkspaceShells();
    finish(shell);
    await Promise.resolve();
    expect(useBridgeWorkspaceShellsStore.getState().byWorkspaceId).toEqual({});
  });
});

describe("the board layout choice", () => {
  const initial = useAppStore.getInitialState();
  // Restored exactly: later files tell a bridge-less test run by the key's absence.
  const globalWithWindow = globalThis as { window?: unknown };
  const hadWindow = "window" in globalWithWindow;
  const originalWindow = globalWithWindow.window;
  beforeEach(() => {
    globalWithWindow.window = { api: {} };
  });
  afterEach(() => {
    useAppStore.setState(initial, true);
    if (hadWindow) globalWithWindow.window = originalWindow;
    else delete globalWithWindow.window;
  });

  test("defaults to tree, persists table, and reads anything else as tree", () => {
    expect(initial.settings.bridgeBoardLayout).toBe("tree");
    expect(normalizeBridgeBoardLayout("table")).toBe("table");
    expect(normalizeBridgeBoardLayout("cards")).toBe("cards");
    expect(normalizeBridgeBoardLayout("grid")).toBe("tree");
    useAppStore.getState().updateSettings({ patch: { bridgeBoardLayout: "table" } });
    expect(useAppStore.getState().settings.bridgeBoardLayout).toBe("table");

    const options = createAppStorePersistenceOptions();
    const restore = (settings: Record<string, unknown>) => {
      const state = { ...initial, settings } as unknown as AppState;
      options.onRehydrateStorage()(state);
      return state;
    };
    const written = options.partialize(useAppStore.getState());
    expect(restore(JSON.parse(JSON.stringify(written.settings))).settings.bridgeBoardLayout).toBe("table");
    expect(restore({ bridgeBoardLayout: 3 }).settings.bridgeBoardLayout).toBe("tree");
    expect(restore({}).settings.bridgeBoardLayout).toBe("tree");
  });
});

describe("Bridge conversation filters", () => {
  test("workspace PRs respect the selected filter and the search", () => {
    const failed = { ...need("docs", "ignored", "pr-checks-failed"), taskId: undefined,
      source: "pr" as const, prUrl: "https://example.org/repository/pull/127" };
    const ready = { ...failed, kind: "pr-ready-to-merge" as const };
    expect(bridgePrMatches(failed, "attention", "")).toBeFalse();
    expect(bridgePrMatches(failed, "progress", "docs")).toBeTrue();
    expect(bridgePrMatches(failed, "problems", "127")).toBeTrue();
    expect(bridgePrMatches(failed, "results", "other")).toBeFalse();
    expect(bridgePrMatches(ready, "problems", "")).toBeFalse();
    expect(bridgePrMatches(ready, "progress", "")).toBeFalse();
    expect(bridgePrMatches(ready, "results", "project")).toBeTrue();
    expect(bridgePrMatches(ready, "all", "")).toBeTrue();
  });

  test("the same conversation can require two answers, be running and have a result", () => {
    const row = fixture().find((row) => row.task.id === "running")!;
    const target = { workspaceId: row.workspaceId, taskId: row.task.id, repositoryPath: row.repositoryPath };
    const result = { ...target, turnId: "previous", id: "result", repositoryName: "project", workspaceName: "ws",
      taskTitle: "running", outcome: "completed" as const, summary: "Report", createdAt: minutesAgo(12), reviewedAt: minutesAgo(5) };
    const args = { rows: [row], runs: {}, pauses: {}, results: [result], items: [
      need(row.workspaceId, row.task.id, "approval", 3),
      need(row.workspaceId, row.task.id, "user-input", 6),
      { ...need(row.workspaceId, row.task.id, "run-failed"), repositoryPath: "/tmp/another" },
    ] };
    const entries = bridgeRows(args);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ attention: true, progress: true, results: true, problems: false,
      state: "approval", waitingSince: minutesAgo(6) });
    expect(entries[0]!.requests).toHaveLength(2);
    expect(bridgeRows({ ...args, results: [{ ...result, markedReviewedAt: minutesAgo(1) }] })[0]!.results).toBeFalse();
  });

  test("problems and automatic waits stay in progress without requesting answers", () => {
    const row = fixture().find((row) => row.task.id === "idle")!;
    const args = { rows: [row], runs: {}, pauses: {}, results: [], items: [] };
    for (const kind of ["agent-run-stuck", "run-failed", "agent-run-blocked"] as const) {
      expect(bridgeRows({ ...args, items: [need(row.workspaceId, row.task.id, kind)] })[0])
        .toMatchObject({ attention: false, progress: true, problems: true });
    }
    const pr = { ...need(row.workspaceId, row.task.id, "pr-checks-failed"), source: "pr" as const };
    expect(bridgeRows({ ...args, items: [pr] })[0])
      .toMatchObject({ attention: false, progress: true, problems: true, results: true });
    const pause = { workspaceId: row.workspaceId, providerId: "codex" as const, stoppedTurn: true, pausedAt: NOW, resetsAt: null, autoResumeAt: NOW + 60000 };
    expect(bridgeRows({ ...args, pauses: { idle: pause } })[0])
      .toMatchObject({ attention: false, progress: true, problems: false, state: "waiting" });
    expect(bridgeRows({ ...args, pauses: { idle: { ...pause, autoResumeAt: undefined } } })[0])
      .toMatchObject({ attention: true, progress: true, problems: true });
    expect(bridgeRows(args)[0]).toMatchObject({ attention: false, progress: false, problems: false, results: false });
  });
});
