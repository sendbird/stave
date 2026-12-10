import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useSharedNow } from "@/components/aui/components/DurationTimer";
import { WorkspaceProgressTaskTreeView } from "@/components/layout/WorkspaceProgressTaskTree";
import { workspaceProgressTaskTreeStyles } from "@/components/layout/workspace-progress-task-tree.styles";
import { sx } from "@/components/aui/utils/stylex";
import { applyProviderTurnActivityEvents } from "@/lib/providers/turn-status";
import { useAppStore } from "@/store/app.store";

describe("WorkspaceProgressTaskTreeView", () => {
  test("renders a one-depth tree of open tasks with provider marks and loaders", () => {
    const html = renderToStaticMarkup(
      createElement(WorkspaceProgressTaskTreeView, {
        items: [
          {
            taskId: "task-running",
            title: "Stream the workspace tree",
            status: "running",
            providerId: "claude-code",
          },
          {
            taskId: "task-idle",
            title: "Later cleanup",
            status: "idle",
            providerId: "codex",
          },
        ],
        onOpenTask: () => {},
      }),
    );

    expect(html).toContain('data-testid="workspace-progress-tasks"');
    expect(html).toContain('aria-label="Open tasks"');
    expect(html).toContain('data-workspace-progress-task="task-running"');
    expect(html).toContain('data-workspace-progress-status="running"');
    expect(html).toContain("Stream the workspace tree");
    expect(html).toContain("Later cleanup");
    // A running task wears the shared working mark; the provider has its own icon.
    expect(html).toContain('data-state="working"');
    expect(html).toContain('data-motion="moving"');
    expect(html).toContain("claude-color.svg");
    expect(html).toContain("codex-color.svg");
    // One-depth list: no indent-guide border, only the parent-row inset.
    expect(html).toContain(sx(workspaceProgressTaskTreeStyles.list));
  });

  test("shows a pulse loader while the open-task list is still resolving", () => {
    const html = renderToStaticMarkup(
      createElement(WorkspaceProgressTaskTreeView, {
        items: [],
        loading: true,
        onOpenTask: () => {},
      }),
    );

    expect(html).toContain('data-workspace-progress-loading="true"');
    expect(html).toContain("Loading tasks");
    expect(html).toContain('data-loader-variant="pulse"');
  });

  test("renders nothing when the workspace has no open task rows", () => {
    const html = renderToStaticMarkup(
      createElement(WorkspaceProgressTaskTreeView, {
        items: [],
        onOpenTask: () => {},
      }),
    );

    expect(html).toBe("");
  });

  test("a folded task's queued messages read on the disclosure, and a shown task's on its row", () => {
    const folded = renderToStaticMarkup(
      createElement(WorkspaceProgressTaskTreeView, {
        items: [],
        hiddenCount: 1,
        hiddenQueued: { count: 2, pausedCount: 2 },
        onToggleExpanded: () => {},
        onOpenTask: () => {},
      }),
    );
    // No visible row, yet the workspace says what waits and offers to expand.
    expect(folded).toContain('data-workspace-progress-disclosure="true"');
    expect(folded).toContain('aria-expanded="false"');
    expect(folded).toContain('data-workspace-progress-hidden-queued="2"');
    expect(folded).toContain("2 queued · paused");
    expect(folded).toContain("+1 more task");

    const mixed = renderToStaticMarkup(
      createElement(WorkspaceProgressTaskTreeView, {
        items: [],
        hiddenCount: 2,
        hiddenQueued: { count: 3, pausedCount: 2 },
        onToggleExpanded: () => {},
        onOpenTask: () => {},
      }),
    );
    expect(mixed).toContain("3 queued · 2 paused");

    const expanded = renderToStaticMarkup(
      createElement(WorkspaceProgressTaskTreeView, {
        items: [
          { taskId: "task-held", title: "Payments", status: "idle", providerId: "codex" },
          { taskId: "task-plain", title: "Docs", status: "idle", providerId: "codex" },
        ],
        expanded: true,
        hiddenQueued: { count: 2, pausedCount: 2 },
        queuedByTask: new Map([["task-held", { count: 2, paused: true }]]),
        onToggleExpanded: () => {},
        onOpenTask: () => {},
      }),
    );
    expect(expanded).toContain('data-workspace-progress-queued="2"');
    expect(expanded).toContain('aria-label="Payments, Idle, 2 queued · paused"');
    expect(expanded.match(/data-workspace-progress-queued=/g)).toHaveLength(1);
    // Expanded, the disclosure is "Show fewer" alone: the rows say the counts.
    expect(expanded).not.toContain("data-workspace-progress-hidden-queued");
  });

  describe("a running task's progress line", () => {
    // Server rendering reads the store's initial state, so the case writes there.
    const initial = useAppStore.getInitialState();
    const original = { ...initial };
    afterEach(() => Object.assign(initial, original));

    const render = (showProgress: boolean) => {
      // SSR does not subscribe to the ticker. Seed activity relative to the
      // same snapshot as the row, even in a long-lived shared test process.
      let now = 0;
      function ClockSnapshot() {
        now = useSharedNow(false);
        return null;
      }
      renderToStaticMarkup(createElement(ClockSnapshot));
      const activity = applyProviderTurnActivityEvents({
        activityByTask: {},
        taskId: "task-running",
        turnId: "turn-1",
        providerId: "claude-code",
        events: [{ type: "tool", toolUseId: "read-1", toolName: "Read", input: JSON.stringify({ file_path: "src/a.ts" }), state: "input-available" }],
        now: now - 65_000,
      });
      Object.assign(initial, {
        activeWorkspaceId: "ws",
        activeTurnIdsByTask: { "task-running": "turn-1" },
        providerTurnActivityByTask: activity,
        messagesByTask: {},
      });
      return renderToStaticMarkup(
        createElement(WorkspaceProgressTaskTreeView, {
          items: [
            { taskId: "task-running", title: "Stream the workspace tree", status: "running", providerId: "claude-code" },
            { taskId: "task-idle", title: "Later cleanup", status: "idle", providerId: "codex" },
          ],
          workspaceId: "ws",
          showProgress,
          onOpenTask: () => {},
        }),
      );
    };

    test("sits on the running task's own row, with the time in a slot of its own", () => {
      const html = render(true);
      expect(html.match(/data-task-run-progress="working"/g)).toHaveLength(1);
      expect(html).toContain(">Read file<");
      // The time sits in its own span after the words, using the seeded clock.
      expect(html).toMatch(/>Read file<\/span><span[^>]*>1m<\/span>/);
      expect(html).toContain(sx(workspaceProgressTaskTreeStyles.progress));
    });

    test("stays off when the rows are compact", () => {
      expect(render(false)).not.toContain("data-task-run-progress");
    });
  });
});

test("folded open tasks are offered as +N more and can be shown again as fewer", () => {
  const items = [{ taskId: "task-running", title: "Stream", status: "running" as const, providerId: "codex" as const }];
  const folded = renderToStaticMarkup(createElement(WorkspaceProgressTaskTreeView, { items, onOpenTask: () => {}, hiddenCount: 2, expanded: false, onToggleExpanded: () => {} }));
  expect(folded).toContain("+2 more tasks");
  expect(folded).toContain('aria-expanded="false"');
  const expanded = renderToStaticMarkup(createElement(WorkspaceProgressTaskTreeView, { items, onOpenTask: () => {}, hiddenCount: 0, expanded: true, onToggleExpanded: () => {} }));
  expect(expanded).toContain("Show fewer");
  const none = renderToStaticMarkup(createElement(WorkspaceProgressTaskTreeView, { items, onOpenTask: () => {}, hiddenCount: 0, expanded: false, onToggleExpanded: () => {} }));
  expect(none).not.toContain("data-workspace-progress-disclosure");
});
