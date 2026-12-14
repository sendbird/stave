import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TurnActivitySurface } from "@/components/session/TurnActivity";
import { turnActivityStyles } from "@/components/session/turn-activity.styles";
import { sx } from "@/components/aui/utils/stylex";
import { buildTaskExecutionSummary } from "@/lib/bridge/task-execution-summary";
import { buildAutoRoutingDecisionRecord } from "@/lib/routing/auto-routing";
import { routeTraceEntryFromRecord } from "@/components/auto-routing";

describe("TurnActivity", () => {
  test("pins changes and verification while optional usage and limits start folded", () => {
    const executionSummary = buildTaskExecutionSummary({
      providerId: "codex",
      messages: [
        {
          id: "assistant-summary",
          role: "assistant",
          model: "gpt-5.6",
          providerId: "codex",
          content: "Implemented Bridge controls.",
          startedAt: "2026-07-31T00:00:00.000Z",
          completedAt: "2026-07-31T00:00:02.000Z",
          usage: { inputTokens: 100, outputTokens: 20 },
          parts: [
            {
              type: "code_diff",
              filePath: "src/Bridge.tsx",
              oldContent: "",
              newContent: "export const Bridge = true;\n",
              status: "accepted",
            },
          ],
        },
      ],
    });
    const baseProps = {
      activeTurnId: "turn-summary",
      activity: {
        turnId: "turn-summary",
        providerId: "codex" as const,
        startedAt: 1_000,
        lastEventAt: 2_000,
        stalledAt: null,
        pendingInteraction: null,
        workItemsById: {},
        orderedWorkItemIds: [],
      },
      isPlanPreparing: false,
      workItems: [],
      todos: [],
      executionSummary,
    };

    const panel = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...baseProps,
        variant: "panel",
      }),
    );
    expect(panel).toContain('data-summary-layout="panel"');
    expect(panel).toContain("Task execution summary");
    expect(panel.indexOf('data-testid="turn-activity-list"')).toBeLessThan(
      panel.indexOf('data-summary-layout="panel"'),
    );
    const pinnedClass = sx(turnActivityStyles.summaryPinned);
    for (const token of pinnedClass.split(/\s+/)) {
      expect(panel).toContain(token);
    }
    // Sibling of the scrolling list, not a descendant: the list wrapper
    // closes before the pinned summary section opens.
    expect(panel).toMatch(
      /data-testid="turn-activity-list"[\s\S]*<\/div>\s*<div[^>]*>\s*<section[^>]*data-summary-layout="panel"/,
    );

    // Usage and headroom sit with the other metrics, not behind a toggle.
    expect(panel).not.toContain("<details");
    const metrics = panel.slice(panel.indexOf('data-summary-layout="panel"'));
    expect(metrics).toContain('data-metric="usage"');

    const docked = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...baseProps,
        variant: "docked",
      }),
    );
    expect(docked).toContain('data-summary-layout="shelf"');
    expect(docked).not.toContain('data-summary-layout="panel"');
    expect(docked).not.toMatch(
      /data-testid="turn-activity-list"[\s\S]*<\/div>\s*<section[^>]*data-summary-layout=/,
    );
  });

  test("swaps the header loader for an outcome glyph once the turn ends", () => {
    const liveProps = {
      activeTurnId: "turn-rest",
      activity: {
        turnId: "turn-rest",
        providerId: "claude-code" as const,
        startedAt: 1_000,
        lastEventAt: 2_000,
        stalledAt: null,
        pendingInteraction: null,
        workItemsById: {},
        orderedWorkItemIds: [],
      },
      isPlanPreparing: false,
      workItems: [],
      todos: [],
    };

    const live = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...liveProps,
        variant: "panel" as const,
      }),
    );
    expect(live).toContain('data-testid="turn-activity-loader"');
    expect(live).not.toContain("data-rest-mark");

    // A replayed turn is at rest: a paused loader would hold whichever frame
    // it stopped on, so the header shows the outcome instead.
    const replayed = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...liveProps,
        activeTurnId: null,
        activity: { ...liveProps.activity, completedAt: 3_000 },
        replayOutcome: "completed" as const,
        variant: "panel" as const,
      }),
    );
    expect(replayed).toContain('data-rest-mark="completed"');
    const restSlot = replayed.slice(
      replayed.indexOf('data-testid="turn-activity-loader"'),
    );
    expect(restSlot.slice(0, restSlot.indexOf("</span>"))).not.toContain(
      "stave-loader",
    );

    const failed = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...liveProps,
        activeTurnId: null,
        activity: { ...liveProps.activity, completedAt: 3_000 },
        replayOutcome: "failed" as const,
        variant: "panel" as const,
      }),
    );
    expect(failed).toContain('data-rest-mark="failed"');
  });

  test("reuses the task execution summary in the expanded shelf", () => {
    const executionSummary = buildTaskExecutionSummary({
      providerId: "codex",
      messages: [
        {
          id: "assistant-summary",
          role: "assistant",
          model: "gpt-5.6",
          providerId: "codex",
          content: "Implemented Bridge controls.",
          startedAt: "2026-07-31T00:00:00.000Z",
          completedAt: "2026-07-31T00:00:02.000Z",
          usage: { inputTokens: 100, outputTokens: 20 },
          parts: [
            {
              type: "code_diff",
              filePath: "src/Bridge.tsx",
              oldContent: "",
              newContent: "export const Bridge = true;\n",
              status: "accepted",
            },
          ],
        },
      ],
    });
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-summary",
        activity: {
          turnId: "turn-summary",
          providerId: "codex",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: null,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [],
        todos: [],
        executionSummary,
      }),
    );

    expect(html).toContain("Task execution summary");
    expect(html).toContain("1 file");
    expect(html).toContain("120 tokens");
    // Account limit and context headroom share one "Headroom" tile. The shelf
    // drops the Elapsed and Agents tiles: the header already shows elapsed and
    // the Agents block above already counts the agents.
    expect(html).toContain("Headroom");
    expect(html).not.toContain('data-metric="elapsed"');
    expect(html).not.toContain('data-metric="agents"');
    expect(html).not.toContain(">Context left<");
    expect(html).not.toContain(">Account limit<");
    expect(html.match(/data-metric="/g)).toHaveLength(4);
  });

  test("keeps Cursor headroom free of Codex account-limit numbers", () => {
    // One reported fact keeps the grid mounted: a grid that only says
    // "Not reported" is dropped from the shelf altogether.
    const executionSummary = buildTaskExecutionSummary({
      providerId: "cursor",
      messages: [
        {
          id: "assistant-cursor",
          role: "assistant",
          model: "cursor-default",
          providerId: "cursor",
          content: "Checked the diagnostics.",
          startedAt: "2026-07-31T00:00:00.000Z",
          completedAt: "2026-07-31T00:00:02.000Z",
          usage: { inputTokens: 40, outputTokens: 10 },
          parts: [],
        },
      ],
      rateLimits: {
        claude: {
          source: "oauth",
          session: { usedPercent: 18, resetsAt: 10 },
          weekly: { usedPercent: 72, resetsAt: 20 },
          fableWeekly: null,
          error: null,
        },
        codex: {
          source: "rpc",
          buckets: [
            {
              limitId: "standard",
              limitName: "Standard",
              planType: "pro",
              primary: {
                usedPercent: 42,
                windowDurationMins: 300,
                resetsAt: 30,
              },
              secondary: {
                usedPercent: 67,
                windowDurationMins: 10_080,
                resetsAt: 40,
              },
              individualLimit: null,
              credits: null,
            },
          ],
          error: null,
        },
      },
    });
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-cursor",
        activity: {
          turnId: "turn-cursor",
          providerId: "cursor",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: null,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [],
        todos: [],
        executionSummary,
      }),
    );

    expect(html).toContain("Headroom");
    expect(html).toContain("Not reported");
    expect(html).not.toContain("67% limit");
    expect(html).not.toContain("Standard");
  });

  test("reads headroom as room left and colors the diff", () => {
    const executionSummary = buildTaskExecutionSummary({
      providerId: "codex",
      messages: [
        {
          id: "assistant-stats",
          role: "assistant",
          model: "gpt-5.6",
          providerId: "codex",
          content: "Updated the panel.",
          usage: { inputTokens: 80, outputTokens: 20 },
          parts: [
            {
              type: "code_diff",
              filePath: "src/Bridge.tsx",
              oldContent: "const a = 1;\n",
              newContent: "const a = 2;\nconst b = 3;\n",
              status: "accepted",
            },
          ],
        },
      ],
      rateLimits: {
        claude: {
          source: "oauth",
          session: { usedPercent: 18, resetsAt: 10 },
          weekly: { usedPercent: 72, resetsAt: 20 },
          fableWeekly: null,
          error: null,
        },
        codex: {
          source: "rpc",
          buckets: [
            {
              limitId: "standard",
              limitName: "Standard",
              planType: "pro",
              primary: {
                usedPercent: 42,
                windowDurationMins: 300,
                resetsAt: 30,
              },
              secondary: {
                usedPercent: 67,
                windowDurationMins: 10_080,
                resetsAt: 40,
              },
              individualLimit: null,
              credits: null,
            },
          ],
          error: null,
        },
        cursor: {
          source: "unavailable",
          planType: null,
          monthly: null,
          buckets: [],
          error: "not loaded",
        },
        kiro: {
          source: "unavailable",
          planName: null,
          monthly: null,
          buckets: [],
          overagesEnabled: null,
          error: "not loaded",
        },
      },
    });
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-stats",
        activity: {
          turnId: "turn-stats",
          providerId: "codex",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: null,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [],
        todos: [],
        executionSummary,
        variant: "panel",
      }),
    );

    expect(html).toContain("1 file");
    expect(html).toContain("+2");
    expect(html).toContain("−1");
    expect(html).toContain("33% left");
    expect(html).toContain("67% used");
    expect(html).toContain('role="meter"');
    expect(html).not.toContain("% limit");
  });

  test("surfaces Kiro context percent and credits instead of a zero-token turn", () => {
    const executionSummary = buildTaskExecutionSummary({
      providerId: "kiro",
      messages: [
        {
          id: "kiro-assistant",
          role: "assistant",
          model: "auto",
          providerId: "kiro",
          content: "Done.",
          usage: {
            inputTokens: 0,
            outputTokens: 0,
            contextUsedPercent: 3.671,
            contextCostAmount: 0.05413,
            contextCostCurrency: "credits",
          },
          parts: [{ type: "text", text: "Done." }],
        },
      ],
    });
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-kiro",
        activity: {
          turnId: "turn-kiro",
          providerId: "kiro",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: null,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [],
        todos: [],
        executionSummary,
      }),
    );

    // The Headroom tile reports what is left, so a 3.671% used report reads as
    // 96% remaining rather than repeating the used figure.
    expect(html).toContain("96% ctx left");
    expect(html).not.toContain("3.7% ctx");
    expect(html).toContain("0.0541 credits");
    expect(html).not.toContain("0 tokens");
  });

  test("renders live agent work in the stacked activity shelf", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-1",
        activity: {
          turnId: "turn-1",
          providerId: "codex",
          startedAt: Date.now() - 12_000,
          lastEventAt: Date.now(),
          stalledAt: null,
          pendingInteraction: null,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [
          {
            id: "agent-1",
            kind: "subagent",
            status: "running",
            title: "Review Lens diagnostics",
            detail: "Inspecting CDP object lifecycle",
            toolUseId: "tool-1",
            progressMessages: ["Inspecting CDP object lifecycle"],
            startedAt: 1_000,
            updatedAt: 2_000,
            elapsedSeconds: 12,
          },
        ],
        todos: [],
      }),
    );

    expect(html).toContain('data-testid="turn-activity-stack"');
    expect(html).toContain('data-testid="turn-activity"');
    expect(html).toContain('data-testid="turn-activity-loader"');
    // A running subagent hands the work off.
    expect(html).toContain('data-run-mark="subagent"');
    expect(html).toContain('data-loader-variant="handoff"');
    expect(html).toContain('data-loader-cadence="reduced"');
    expect(html).toContain('data-loader-paused="false"');
    expect(html).toContain("Turn activity");
    expect(html).toContain("Review Lens diagnostics");
    expect(html).toContain("Inspecting CDP object lifecycle");
    expect(html).not.toContain("Agents");
    expect(html).not.toContain("animate-spin");
  });

  test("a stalled turn stops moving and shows the still warning mark", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-stalled",
        activity: {
          turnId: "turn-stalled",
          providerId: "codex",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: 3_000,
          pendingInteraction: null,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [],
        todos: [],
      }),
    );

    expect(html).toContain('data-run-mark="stalled"');
    expect(html).toContain('data-state="halted"');
    expect(html).not.toContain("data-loader-variant");
  });

  test("a turn waiting for approval shows the still approval glyph, not a held loader", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-approval",
        activity: {
          turnId: "turn-approval",
          providerId: "claude-code",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: "approval",
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [
          {
            id: "bash-1",
            kind: "tool",
            status: "running",
            title: "Run tests",
            progressMessages: [],
            startedAt: 1_000,
            updatedAt: 2_000,
          },
        ],
        todos: [],
      }),
    );

    expect(html).toContain('data-run-mark="approval"');
    expect(html).toContain('data-state="approval"');
    expect(html).not.toContain("data-loader-variant");
  });

  test("expands the remaining activities by default and collapses them when the setting is off", () => {
    const activity = {
      turnId: "turn-2",
      providerId: "claude-code" as const,
      startedAt: 1_000,
      lastEventAt: 2_000,
      stalledAt: null,
      pendingInteraction: null,
      workItemsById: {},
      orderedWorkItemIds: [],
    };
    const workItems = [
      {
        id: "agent-1",
        kind: "subagent" as const,
        status: "running" as const,
        title: "Featured headline item",
        toolUseId: "tool-1",
        progressMessages: [],
        startedAt: 1_000,
        updatedAt: 2_000,
      },
      {
        id: "agent-2",
        kind: "subagent" as const,
        status: "running" as const,
        title: "Collapsed list item",
        toolUseId: "tool-2",
        progressMessages: [],
        startedAt: 1_000,
        updatedAt: 2_000,
      },
    ];

    const expandedHtml = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-2",
        activity,
        isPlanPreparing: false,
        workItems,
        todos: [],
        expandedByDefault: true,
      }),
    );
    // Expanded: the header summarizes and every row stays in the list.
    expect(expandedHtml).toContain("2 running");
    expect(expandedHtml).toContain("Featured headline item");
    expect(expandedHtml).toContain("Collapsed list item");
    // Nothing has finished yet, so the ratio stays out of the header.
    expect(expandedHtml).not.toContain("0/2");
    expect(expandedHtml).toContain('aria-expanded="true"');

    const collapsedHtml = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-2",
        activity,
        isPlanPreparing: false,
        workItems,
        todos: [],
        expandedByDefault: false,
      }),
    );
    // Collapsed: the header falls back to the most urgent row plus an overflow
    // count, and the list is gone.
    expect(collapsedHtml).toContain("Featured headline item");
    expect(collapsedHtml).not.toContain("Collapsed list item");
    expect(collapsedHtml).toContain("+1");
    expect(collapsedHtml).toContain('aria-expanded="false"');
  });

  test("ranks blocked work first and keeps finished rows in place", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-3",
        activity: {
          turnId: "turn-3",
          providerId: "claude-code",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: "approval",
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [
          {
            id: "done-1",
            kind: "tool",
            status: "completed",
            title: "Read",
            detail: "session/TurnActivity.tsx",
            progressMessages: [],
            startedAt: 1_000,
            updatedAt: 2_000,
          },
          {
            id: "agent-1",
            kind: "subagent",
            status: "running",
            title: "Audit the shelf",
            badge: "Explore",
            progressMessages: [],
            startedAt: 1_000,
            updatedAt: 2_000,
          },
        ],
        todos: [],
        expandedByDefault: true,
      }),
    );

    // The attention state names itself instead of showing raw counts.
    expect(html).toContain("Awaiting approval");
    expect(html).toContain("Explore");
    expect(html).not.toContain("Completed (1)");
    expect(html).toContain("1/3");
    expect(html.indexOf("Approval needed")).toBeLessThan(
      html.indexOf("Audit the shelf"),
    );
    // Finished work keeps its original keyed row instead of moving behind a
    // nested disclosure when its status changes.
    expect(html).toContain("session/TurnActivity.tsx");
  });

  test("stays mounted behind a pending interaction card without repeating it", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-interaction",
        activity: {
          turnId: "turn-interaction",
          providerId: "claude-code",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: "user_input",
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [],
        todos: [{ content: "Verify the shelf", status: "in_progress" }],
        expandedByDefault: true,
        hasPendingInteractionCard: true,
      }),
    );

    // The shelf used to unmount here, replaying its enter animation once the
    // card resolved. It now keeps rendering the surrounding work instead.
    expect(html).toContain('data-testid="turn-activity"');
    expect(html).not.toContain('data-testid="turn-activity-list"');
    expect(html).not.toContain("Verify the shelf");
    // The chat card already asks the question, so the shelf drops its own row.
    expect(html).not.toContain("Input needed");
    // The header still names the attention state.
    expect(html).toContain("Waiting for your input");
  });

  test("names the state instead of parking on a completed count", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-finished-rows",
        activity: {
          turnId: "turn-finished-rows",
          providerId: "claude-code",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: null,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [
          {
            id: "tool-1",
            kind: "tool",
            status: "completed",
            title: "Read",
            progressMessages: [],
            startedAt: 1_000,
            updatedAt: 2_000,
          },
          {
            id: "tool-2",
            kind: "tool",
            status: "completed",
            title: "Edit",
            progressMessages: [],
            startedAt: 1_000,
            updatedAt: 2_000,
          },
        ],
        todos: [],
        expandedByDefault: true,
      }),
    );

    // Every tracked row has finished while the model streams its answer, so the
    // header says what is happening rather than `2 done`.
    expect(html).toContain("Working on your request");
    expect(html).not.toContain("2 done");
    // The ratio still carries the numbers.
    expect(html).toContain("2/2");
    expect(html).toContain("Read");
    expect(html).toContain("Edit");
    expect(html).not.toContain("Completed (2)");
  });

  test("renders a completed provider failure without a second loading indicator", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-failed",
        activity: {
          turnId: "turn-failed",
          providerId: "claude-code",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: null,
          turnError: "Provider stream failed",
          completedAt: 2_000,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [],
        todos: [],
      }),
    );

    expect(html).toContain("Turn failed");
    expect(html).toContain("Provider stream failed");
    expect(html).toContain('data-testid="turn-activity-loader"');
    expect(html).not.toContain("animate-spin");
  });

  test("renders host-specific chrome per variant, with placement left to Settings", () => {
    const baseProps = {
      activeTurnId: "turn-variant",
      activity: {
        turnId: "turn-variant",
        providerId: "claude-code" as const,
        startedAt: 1_000,
        lastEventAt: 2_000,
        stalledAt: null,
        pendingInteraction: null,
        workItemsById: {},
        orderedWorkItemIds: [],
      },
      isPlanPreparing: false,
      workItems: [
        {
          id: "tool-variant",
          kind: "tool" as const,
          status: "running" as const,
          title: "Inspect the variant",
          progressMessages: [],
          startedAt: 1_000,
          updatedAt: 2_000,
        },
      ],
      todos: [],
    };
    const placementLabels = [
      "Dock turn activity above the input",
      "Float turn activity over the chat",
      "Show turn activity in the side panel",
    ];

    const docked = renderToStaticMarkup(
      createElement(TurnActivitySurface, { ...baseProps, variant: "docked" }),
    );
    // Docked keeps the tucked-under-composer chrome; placement moved to
    // Settings, so no surface offers the other placements any more.
    expect(docked).toContain('data-variant="docked"');
    expect(docked).toContain("turn-activity-surface");
    for (const label of placementLabels) {
      expect(docked).not.toContain(label);
    }

    // Inside the composer shelf the list is a section of the shelf: no
    // header, no surface of its own.
    const inline = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...baseProps,
        variant: "docked",
        chrome: "list",
        expandedByDefault: false,
      }),
    );
    expect(inline).toContain('data-chrome="list"');
    expect(inline).not.toContain("turn-activity-surface");
    expect(inline).not.toContain('data-testid="turn-activity-loader"');
    expect(inline).toContain('data-testid="turn-activity-list"');
    expect(inline).toContain("Inspect the variant");

    const floating = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...baseProps,
        variant: "floating",
        chrome: "list",
        dragHandleProps: { onPointerDown: () => {} },
        onClose: () => {},
      }),
    );
    // The floating card keeps a grip to drag and close it, and no status line:
    // the composer shelf already says what the turn is doing.
    // The grab-handle chrome is a StyleX class (hashed), so it is checked by
    // style identity rather than the literal `cursor-grab` utility.
    expect(floating).toContain('data-variant="floating"');
    expect(floating).not.toContain("turn-activity-surface");
    expect(floating).toContain('data-testid="turn-activity-floating-grip"');
    for (const token of sx(turnActivityStyles.headerGrab).split(/\s+/)) {
      expect(floating).toContain(token);
    }
    expect(floating).toContain('aria-label="Close the activity card"');
    expect(floating).not.toContain('data-testid="turn-activity-loader"');

    const panel = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...baseProps,
        variant: "panel",
        chrome: "list",
      }),
    );
    expect(panel).toContain('data-variant="panel"');
    expect(panel).toContain("Inspect the variant");
    expect(panel).not.toContain('data-testid="turn-activity-loader"');
    for (const label of placementLabels) {
      expect(panel).not.toContain(label);
    }
  });

  test("says so when a list-only host has nothing to list yet", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-empty",
        activity: {
          turnId: "turn-empty",
          providerId: "codex",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: null,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [],
        todos: [],
        variant: "panel",
        chrome: "list",
      }),
    );
    expect(html).toContain("The turn has not reported a step yet.");
    expect(html).not.toContain('data-testid="turn-activity-list"');
  });

  test("keeps the panel activity list expanded regardless of the default setting", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-panel-expanded",
        activity: {
          turnId: "turn-panel-expanded",
          providerId: "claude-code",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: null,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [
          {
            id: "tool-panel",
            kind: "tool",
            status: "running",
            title: "Inspect panel activity",
            progressMessages: [],
            startedAt: 1_000,
            updatedAt: 2_000,
          },
        ],
        todos: [],
        expandedByDefault: false,
        variant: "panel",
      }),
    );

    expect(html).toContain('data-testid="turn-activity-list"');
    expect(html).toContain("Inspect panel activity");
    expect(html).not.toContain("Expand turn activity");
    expect(html).not.toContain("Minimize turn activity");
  });

  test("makes a row with a tool call reveal-able and leaves the rest inert", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-reveal",
        activity: {
          turnId: "turn-reveal",
          providerId: "claude-code",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: null,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [
          {
            id: "tool-revealable",
            kind: "tool",
            status: "completed",
            title: "Search the repo",
            toolUseId: "toolu_reveal",
            progressMessages: [],
            startedAt: 1_000,
            updatedAt: 2_000,
          },
          {
            id: "tool-inert",
            kind: "tool",
            status: "completed",
            title: "Unlinked step",
            progressMessages: [],
            startedAt: 1_000,
            updatedAt: 2_000,
          },
        ],
        todos: [{ content: "Write it up", status: "pending" }],
        onSelectTool: () => {},
        variant: "panel",
      }),
    );

    // Exactly one row becomes a button: a todo or a work item without a tool
    // id would be a control that navigates nowhere.
    expect(html.match(/data-turn-activity-revealable="true"/g)).toHaveLength(1);
    expect(html).toContain("Search the repo — show in conversation");
    expect(html).not.toContain("Unlinked step — show in conversation");
  });

  test("prints the turn timeline offset in the panel but not in the shelf", () => {
    const props = {
      activeTurnId: "turn-offset",
      activity: {
        turnId: "turn-offset",
        providerId: "claude-code" as const,
        startedAt: 1_000,
        lastEventAt: 200_000,
        stalledAt: null,
        pendingInteraction: null,
        workItemsById: {},
        orderedWorkItemIds: [],
      },
      isPlanPreparing: false,
      workItems: [
        {
          id: "tool-late",
          kind: "tool" as const,
          status: "completed" as const,
          title: "Late step",
          progressMessages: [],
          startedAt: 91_000,
          updatedAt: 95_000,
        },
      ],
      todos: [],
    };

    const panel = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...props,
        variant: "panel",
      }),
    );
    // 90s into the turn, and a 4s duration derived from the timestamps even
    // though no provider reported `elapsedSeconds`.
    expect(panel).toContain("+1m 30s");
    expect(panel).toContain("Started +1m 30s into the turn");
    expect(panel).toContain("4s");

    const docked = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...props,
        variant: "docked",
      }),
    );
    // The composer-width shelf has no column to spare for the offset.
    expect(docked).not.toContain("+1m 30s");
    expect(docked).toContain("4s");
  });

  test("wraps row copy in the panel and keeps the shelf on one line", () => {
    const longPath = "fix__turn-activity-panel-cards--1g4ubf5/src/components/delegation/delegation.styles.ts";
    const props = {
      activeTurnId: "turn-copy",
      activity: {
        turnId: "turn-copy",
        providerId: "claude-code" as const,
        startedAt: 1_000,
        lastEventAt: 2_000,
        stalledAt: null,
        pendingInteraction: null,
        workItemsById: {},
        orderedWorkItemIds: [],
      },
      isPlanPreparing: false,
      workItems: [
        {
          id: "tool-read",
          kind: "tool" as const,
          status: "completed" as const,
          title: `Read ${longPath}`,
          detail: longPath,
          toolName: "Read",
          progressMessages: [],
          startedAt: 1_000,
          updatedAt: 2_000,
        },
      ],
      todos: [],
    };

    const panel = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...props,
        variant: "panel",
      }),
    );
    expect(panel).toContain('data-copy="expanded"');
    expect(panel).toContain(longPath);
    expect(panel).toContain(sx(turnActivityStyles.rowTitleExpanded));
    expect(panel).toContain(sx(turnActivityStyles.rowDetailExpanded));

    const docked = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...props,
        variant: "docked",
      }),
    );
    expect(docked).not.toContain('data-copy="expanded"');
    expect(docked).toContain(longPath);
    expect(docked).not.toContain(sx(turnActivityStyles.rowTitleExpanded));
  });


  describe("replaying a finished turn in the panel", () => {
    const finishedTurn = {
      activeTurnId: "turn-replay",
      activity: {
        turnId: "turn-replay",
        providerId: "codex" as const,
        startedAt: 100_000,
        lastEventAt: 190_000,
        stalledAt: null,
        pendingInteraction: null,
        completedAt: 190_000,
        workItemsById: {},
        orderedWorkItemIds: [],
      },
      isPlanPreparing: false,
      workItems: [
        {
          id: "tool-replay",
          kind: "tool" as const,
          status: "completed" as const,
          title: "Run the migration",
          toolUseId: "tool-replay",
          progressMessages: [],
          startedAt: 130_000,
          updatedAt: 150_000,
        },
      ],
      todos: [],
      variant: "panel" as const,
    };

    test("names the outcome instead of implying the turn is still working", () => {
      const html = renderToStaticMarkup(
        createElement(TurnActivitySurface, {
          ...finishedTurn,
          replayOutcome: "completed" as const,
        }),
      );

      expect(html).toContain('data-replay="completed"');
      expect(html).toContain('data-testid="turn-activity-replay-badge"');
      expect(html).toContain("Last turn");
      expect(html).toContain("Turn finished");
      // The live fallback headline reads as a turn still in flight, which is
      // exactly the confusion replay exists to remove.
      expect(html).not.toContain("Working on your request");
      // The rows the reducer would otherwise have dropped are the point.
      expect(html).toContain("Run the migration");
      // Frozen: total time held at the completion, not ticking against now.
      expect(html).toContain("1m 30s");
    });

    test("keeps an unknown result neutral instead of showing completion", () => {
      const html = renderToStaticMarkup(
        createElement(TurnActivitySurface, { ...finishedTurn, replayOutcome: "unknown" }),
      );
      expect(html).toContain('data-replay="unknown"');
      expect(html).toContain("Turn result unknown");
      expect(html).not.toContain("Turn finished");
      expect(html).toContain("lucide-circle ");
    });

    test("reports a stopped and a failed turn differently", () => {
      expect(
        renderToStaticMarkup(
          createElement(TurnActivitySurface, {
            ...finishedTurn,
            replayOutcome: "stopped" as const,
          }),
        ),
      ).toContain("Turn stopped");
      expect(
        renderToStaticMarkup(
          createElement(TurnActivitySurface, {
            ...finishedTurn,
            activity: { ...finishedTurn.activity, turnError: "stream closed" },
            replayOutcome: "failed" as const,
          }),
        ),
      ).toContain("Turn failed");
    });

    test("a live turn keeps the header free of the replay badge", () => {
      const html = renderToStaticMarkup(
        createElement(TurnActivitySurface, {
          ...finishedTurn,
          activity: { ...finishedTurn.activity, completedAt: undefined },
        }),
      );

      expect(html).not.toContain('data-testid="turn-activity-replay-badge"');
      expect(html).not.toContain("Turn finished");
    });
  });
  test("renders a hook row's provider detail in its own distinct slot", () => {
    const hookWorkItem = {
      kind: "hook" as const,
      status: "completed" as const,
      title: "command",
      progressMessages: [],
      startedAt: 1_000,
      updatedAt: 2_000,
      hookEvent: "sessionStart",
      hookSource: "/Users/dev/.agents/codex/hooks.json",
    };
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-hooks",
        activity: {
          turnId: "turn-hooks",
          providerId: "codex",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: null,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: [
          { ...hookWorkItem, id: "hook:1" },
          { ...hookWorkItem, id: "hook:2" },
        ],
        todos: [],
      }),
    );

    // Normalized: one row for the moment, with the handler count beside it.
    expect(html).toContain("Session start hooks");
    expect(html).toContain("2 handlers");
    // Provider-specific: monospaced and dimmed, so it cannot be mistaken for
    // the normalized half of the row. StyleX hashes the class name, so the
    // provider detail slot is checked by style identity rather than a literal
    // utility string, plus the exact provider text it carries.
    expect(html).toContain("command · codex/hooks.json");
    const providerDetailClass = sx(turnActivityStyles.rowProviderDetail);
    for (const token of providerDetailClass.split(/\s+/)) {
      expect(html).toContain(token);
    }
    expect(html).toContain(
      `<span class="${providerDetailClass}">command · codex/hooks.json</span>`,
    );
    // The old presentation's invented ordinals are gone, and the absolute path
    // never reaches the title.
    expect(html).not.toContain("handler 1");
    expect(html).not.toContain("/Users/dev/.agents");
  });
});

describe("TurnActivity route block", () => {
  const routedRecord = routeTraceEntryFromRecord(buildAutoRoutingDecisionRecord({
    decision: {
      providerId: "claude-code",
      model: "claude-sonnet-5",
      role: "primary",
      taskType: "implementation",
      taskClass: "implement",
      tier: "standard",
      confidence: 0.82,
      source: "heuristic",
      rationale: "implement · medium complexity · 3 files",
      ruleId: "implement",
      ruleReason: "Implementation runs on Sonnet 5 at high effort",
      stance: "balanced",
      signals: {
        taskClass: "implement",
        complexity: "medium",
        sensitive: false,
        fileContextCount: 3,
        lastAssistantProvider: "claude-code",
      },
      providerChanged: false,
      stick: false,
      claudeEffort: "high",
    },
    prompt: "Fix the terminal host close ordering.",
  }));
  const baseProps = {
    activeTurnId: "turn-route",
    activity: {
      turnId: "turn-route",
      providerId: "claude-code" as const,
      startedAt: 1_000,
      lastEventAt: 2_000,
      stalledAt: null,
      pendingInteraction: null,
      workItemsById: {},
      orderedWorkItemIds: [],
    },
    isPlanPreparing: false,
    workItems: [],
    todos: [],
  };

  test("leads the list with the route when Auto picked the model", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...baseProps,
        variant: "panel",
        autoRouting: routedRecord,
        autoRoutingBudgetStepDownAt: 80,
      }),
    );
    const route = html.indexOf('data-testid="turn-activity-route"');
    const agents = html.indexOf('data-testid="delegations-block"');
    expect(route).toBeGreaterThan(-1);
    // Who runs the turn and why comes before what they are doing.
    if (agents !== -1) {
      expect(route).toBeLessThan(agents);
    }
    expect(html).toContain('data-collapsed="true"');
    expect(html).not.toContain('data-testid="route-trace-chain"');
    expect(html).toContain("Sonnet 5");
  });

  test("folds the route to one line in the docked shelf", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        ...baseProps,
        variant: "docked",
        autoRouting: routedRecord,
      }),
    );
    expect(html).toContain('data-testid="turn-activity-route"');
    expect(html).toContain('data-collapsed="true"');
    expect(html).not.toContain('data-testid="route-trace-chain"');
    expect(html).toContain("Sonnet 5");
  });

  test("draws no route block when the model was picked by hand", () => {
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, { ...baseProps, autoRouting: null }),
    );
    expect(html).not.toContain('data-testid="turn-activity-route"');
  });
});
