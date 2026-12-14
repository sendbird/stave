import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TurnActivitySurface } from "@/components/session/TurnActivity";
import { WorkGraphTree } from "@/components/session/WorkGraphTree";
import type { ProviderWorkGraphCapabilities } from "@/lib/providers/provider.types";
import { createWorkGraph } from "@/lib/work-graph/work-graph-reducer";
import {
  ledgerNodeKey,
  providerAgentNodeKey,
  toolCallNodeKey,
  type AgentNode,
  type Interaction,
  type WorkGraph,
} from "@/lib/work-graph/work-graph.types";

/**
 * What the tree owes a reader: the shape of the delegation, an honest account
 * of who is stuck on a person, and never a control the resolver refused. Each
 * test names one of those.
 */

const ALL_CAPABILITIES: ProviderWorkGraphCapabilities = {
  agentIdentity: true,
  nesting: true,
  message: true,
  interrupt: true,
  stop: true,
};

const NO_CAPABILITIES: ProviderWorkGraphCapabilities = {
  agentIdentity: true,
  nesting: true,
  message: false,
  interrupt: false,
  stop: false,
};

function agentNode(overrides: Partial<AgentNode> & { key: string }): AgentNode {
  return {
    identitySource: "provider",
    parentKey: null,
    label: "Agent",
    status: "running",
    startedAt: 1_000,
    updatedAt: 1_000,
    progress: [],
    ...overrides,
  };
}

function graphOf(
  nodes: AgentNode[],
  interactions: Interaction[] = [],
): WorkGraph {
  const base = createWorkGraph({
    turnId: "turn-1",
    providerId: "claude-code",
    startedAt: 1_000,
  });
  return {
    ...base,
    nodesByKey: {
      ...base.nodesByKey,
      ...Object.fromEntries(nodes.map((node) => [node.key, node])),
    },
    orderedNodeKeys: [
      ...base.orderedNodeKeys,
      ...nodes.map((node) => node.key),
    ],
    interactionsById: Object.fromEntries(
      interactions.map((interaction) => [interaction.id, interaction]),
    ),
  };
}

function renderTree(args: {
  graph: WorkGraph | null;
  capabilities?: ProviderWorkGraphCapabilities;
  controlErrorByNodeKey?: Record<string, string>;
  onSelectTool?: (toolUseId: string) => void;
  onInspectAgent?: (node: AgentNode) => void;
}) {
  return renderToStaticMarkup(
    createElement(WorkGraphTree, {
      graph: args.graph,
      now: 5_000,
      capabilities: args.capabilities ?? ALL_CAPABILITIES,
      onControl: () => {},
      ...(args.onSelectTool ? { onSelectTool: args.onSelectTool } : {}),
      ...(args.onInspectAgent ? { onInspectAgent: args.onInspectAgent } : {}),
      ...(args.controlErrorByNodeKey
        ? { controlErrorByNodeKey: args.controlErrorByNodeKey }
        : {}),
    }),
  );
}

describe("WorkGraphTree", () => {
  test("draws nesting as depth, and a flat graph as one level", () => {
    const parentKey = providerAgentNodeKey("claude-code", "agent_parent");
    const childKey = providerAgentNodeKey("claude-code", "agent_child");
    const nestedHtml = renderTree({
      graph: graphOf([
        agentNode({
          key: parentKey,
          agentId: "agent_parent",
          label: "Sweep the callers",
          badge: "Explore",
        }),
        agentNode({
          key: childKey,
          agentId: "agent_child",
          parentKey,
          label: "Read the shelf",
          progress: ["Reading TurnActivity.tsx"],
        }),
      ]),
    });

    expect(nestedHtml).toContain('data-testid="work-graph-tree"');
    expect(nestedHtml).toContain('data-work-graph-depth="0"');
    expect(nestedHtml).toContain('data-work-graph-depth="1"');
    // Root content aligns with the section heading; only nested agents indent.
    expect(nestedHtml).toContain("padding-inline-start:0");
    expect(nestedHtml).toContain("padding-inline-start:14px");
    // The parent's spawn qualifier rides the same badge the shelf uses.
    expect(nestedHtml).toContain("Explore");
    expect(nestedHtml).toContain("Reading TurnActivity.tsx");
    expect(nestedHtml.indexOf("Sweep the callers")).toBeLessThan(
      nestedHtml.indexOf("Read the shelf"),
    );

    const flatHtml = renderTree({
      graph: graphOf([
        agentNode({
          key: parentKey,
          agentId: "agent_parent",
          label: "Sweep the callers",
        }),
        agentNode({
          key: childKey,
          agentId: "agent_child",
          label: "Read the shelf",
        }),
      ]),
    });

    // A provider that never reports nesting produces siblings, not a fake tree.
    expect(flatHtml).toContain('data-work-graph-depth="0"');
    expect(flatHtml).not.toContain('data-work-graph-depth="1"');
    expect(flatHtml).not.toContain("padding-inline-start:22px");
    expect(flatHtml).toContain("Sweep the callers");
    expect(flatHtml).toContain("Read the shelf");
  });

  test("is an APG tree: levels, positions, a branch state and one tab stop", () => {
    const parentKey = providerAgentNodeKey("claude-code", "agent_parent");
    const html = renderTree({
      graph: graphOf([
        agentNode({ key: parentKey, agentId: "agent_parent", label: "Sweep the callers" }),
        agentNode({
          key: providerAgentNodeKey("claude-code", "agent_child"),
          agentId: "agent_child",
          parentKey,
          label: "Read the shelf",
        }),
        agentNode({
          key: providerAgentNodeKey("claude-code", "agent_sibling"),
          agentId: "agent_sibling",
          label: "Check the docs",
          startedAt: 2_000,
        }),
      ]),
      capabilities: NO_CAPABILITIES,
    });

    expect(html).toContain('role="tree"');
    const items = [...html.matchAll(/<li role="treeitem"([^>]*)>/g)].map((match) => match[1]!);
    expect(items).toHaveLength(3);
    // Parent: level 1 of 2 top-level rows, open; child: level 2, a leaf.
    expect(items[0]).toContain('aria-level="1"');
    expect(items[0]).toContain('aria-posinset="1"');
    expect(items[0]).toContain('aria-setsize="2"');
    expect(items[0]).toContain('aria-expanded="true"');
    expect(items[1]).toContain('aria-level="2"');
    expect(items[1]).toContain('aria-setsize="1"');
    expect(items[1]).not.toContain("aria-expanded");
    expect(items[2]).toContain('aria-posinset="2"');
    // Roving tabindex: exactly one row is in the tab order.
    expect(items.filter((attributes) => attributes.includes('tabindex="0"'))).toHaveLength(1);
    expect(items.filter((attributes) => attributes.includes('tabindex="-1"'))).toHaveLength(2);
    // A branch draws a chevron; the leaves keep its column so marks line up.
    expect(html.match(/data-work-graph-disclosure="true"/g)).toHaveLength(1);
    // Every row is named by its label and status, not by its buttons.
    expect(html).toContain("Running, 4s elapsed");
  });

  test("heads the tree with running, needs-you and failed counts in a polite region", () => {
    const blockedKey = providerAgentNodeKey("claude-code", "agent_blocked");
    const html = renderTree({
      graph: graphOf(
        [
          agentNode({ key: blockedKey, agentId: "agent_blocked", label: "Apply" }),
          agentNode({
            key: providerAgentNodeKey("claude-code", "agent_failed"),
            agentId: "agent_failed",
            label: "Migrate",
            status: "failed",
            completedAt: 3_000,
          }),
          agentNode({
            key: providerAgentNodeKey("claude-code", "agent_live"),
            agentId: "agent_live",
            label: "Index",
          }),
        ],
        [{ id: "i-1", nodeKey: blockedKey, kind: "approval", title: "Approve", raisedAt: 1_500 }],
      ),
    });

    expect(html).toMatch(
      /<p aria-live="polite"[^>]*data-testid="work-graph-summary"[^>]*>1 running · 1 needs you · 1 failed<\/p>/,
    );
  });

  test("renders no control the capabilities deny, and says why instead", () => {
    const graph = graphOf([
      agentNode({
        key: providerAgentNodeKey("claude-code", "agent_live"),
        agentId: "agent_live",
        label: "Audit the shelf",
      }),
    ]);

    const steerableHtml = renderTree({ graph, capabilities: ALL_CAPABILITIES });
    expect(steerableHtml).toContain('aria-label="Message Audit the shelf"');
    expect(steerableHtml).toContain('aria-label="Interrupt Audit the shelf"');
    expect(steerableHtml).toContain('aria-label="Stop Audit the shelf"');

    const deniedHtml = renderTree({ graph, capabilities: NO_CAPABILITIES });
    expect(deniedHtml).not.toContain("<button");
    expect(deniedHtml).not.toContain('aria-label="Message Audit the shelf"');
    expect(deniedHtml).toContain(
      "This provider cannot steer one agent without ending the turn.",
    );
  });

  test("a ledger child keeps its Stop where the runtime steers nothing", () => {
    // The child is Stave's own task, stopped through the delegated-task
    // coordinator, so the provider's inability to steer its in-process
    // subagents must not hide a control that works.
    const html = renderTree({
      graph: graphOf([
        agentNode({
          key: ledgerNodeKey("port-callers"),
          identitySource: "ledger",
          delegationKey: "port-callers",
          delegatedTaskId: "task-child",
          label: "Port the callers",
        }),
      ]),
      capabilities: NO_CAPABILITIES,
    });

    expect(html).toContain('aria-label="Stop Port the callers"');
    expect(html).not.toContain('aria-label="Message Port the callers"');
  });

  test("a refused stop says so on the row that offered it", () => {
    // A stop prepared against an identity that has since moved on is refused by
    // design; the refusal has to land where the reader clicked, not somewhere
    // they would have to go looking.
    const key = ledgerNodeKey("port-callers");
    const html = renderTree({
      graph: graphOf([
        agentNode({
          key,
          identitySource: "ledger",
          delegationKey: "port-callers",
          label: "Port the callers",
        }),
      ]),
      capabilities: NO_CAPABILITIES,
      controlErrorByNodeKey: {
        [key]: "That delegated task has already moved on.",
      },
    });

    expect(html).toContain('data-testid="work-graph-control-error"');
    expect(html).toContain("That delegated task has already moved on.");
  });

  test("refuses a control for a node the provider never named", () => {
    const html = renderTree({
      graph: graphOf([
        agentNode({
          key: toolCallNodeKey("toolu_1"),
          identitySource: "tool-call",
          spawnedByToolUseId: "toolu_1",
          label: "Task",
        }),
      ]),
      capabilities: ALL_CAPABILITIES,
    });

    // Every capability is granted; identity is the gate that fails here.
    expect(html).not.toContain("<button");
    expect(html).toContain(
      "This provider does not name the agent behind this call, so it cannot be steered on its own.",
    );
  });

  test("a finished agent keeps its row but loses its controls", () => {
    const html = renderTree({
      graph: graphOf([
        agentNode({
          key: providerAgentNodeKey("claude-code", "agent_done"),
          agentId: "agent_done",
          label: "Summarize the diff",
          status: "cancelled",
          reason: "Cancelled by the parent turn",
        }),
      ]),
      capabilities: ALL_CAPABILITIES,
    });

    expect(html).toContain("Summarize the diff");
    expect(html).toContain("Cancelled by the parent turn");
    // The stopped mark, announced as what happened to it.
    expect(html).toContain('data-state="stopped"');
    expect(html).toContain("Cancelled");
    expect(html).not.toContain("Queued");
    expect(html).not.toContain("<button");
    expect(html).toContain("This agent has already finished.");
  });

  test("shows live elapsed time and freezes a completed agent's duration", () => {
    const liveHtml = renderTree({
      graph: graphOf([
        agentNode({
          key: providerAgentNodeKey("claude-code", "agent_live"),
          agentId: "agent_live",
          label: "Live audit",
          startedAt: 1_000,
          updatedAt: 2_000,
        }),
      ]),
    });
    const completedHtml = renderTree({
      graph: graphOf([
        agentNode({
          key: providerAgentNodeKey("claude-code", "agent_done"),
          agentId: "agent_done",
          label: "Finished audit",
          status: "completed",
          startedAt: 1_000,
          updatedAt: 9_000,
          completedAt: 4_500,
        }),
      ]),
    });

    expect(liveHtml).toContain("4s elapsed");
    // 3.5s, frozen at completion; the shared duration words floor it, as Bridge does.
    expect(completedHtml).toContain("3s elapsed");
    expect(completedHtml).not.toContain("8s elapsed");
  });

  test("makes a node with a spawn call revealable in the transcript", () => {
    const selected: string[] = [];
    const html = renderTree({
      graph: graphOf([
        agentNode({
          key: providerAgentNodeKey("claude-code", "agent_reveal"),
          agentId: "agent_reveal",
          spawnedByToolUseId: "toolu_reveal",
          label: "Trace the reducer",
        }),
      ]),
      onSelectTool: (toolUseId) => selected.push(toolUseId),
    });

    expect(html).toContain('data-work-graph-revealable="true"');
    expect(html).toContain("Trace the reducer — show in conversation");
    // Static rendering cannot dispatch the click; the callback stays untouched
    // until the rendered button is activated in the browser.
    expect(selected).toEqual([]);
  });

  test("labels an inspectable node as activity instead of transcript navigation", () => {
    const html = renderTree({
      graph: graphOf([
        agentNode({
          key: providerAgentNodeKey("claude-code", "agent_inspect"),
          agentId: "agent_inspect",
          spawnedByToolUseId: "toolu_inspect",
          label: "Inspect the runtime",
        }),
      ]),
      onSelectTool: () => {},
      onInspectAgent: () => {},
    });

    expect(html).toContain("Inspect the runtime — view activity");
    expect(html).not.toContain("Inspect the runtime — show in conversation");
  });

  test("collapses completed branches while active agents remain", () => {
    const html = renderTree({
      graph: graphOf([
        agentNode({
          key: providerAgentNodeKey("claude-code", "agent_live"),
          agentId: "agent_live",
          label: "Live audit",
        }),
        agentNode({
          key: providerAgentNodeKey("claude-code", "agent_done"),
          agentId: "agent_done",
          label: "Finished audit",
          status: "completed",
          completedAt: 4_000,
        }),
      ]),
    });

    expect(html).toContain("Live audit");
    // A finished branch leaves the tree until the reader asks for it, so the
    // tree's own rows (and its arrow keys) cover only what is still going on.
    expect(html).not.toContain("Finished audit");
    expect(html).toContain('data-testid="work-graph-completed-toggle"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("1 done");
    expect(html.indexOf("Live audit")).toBeLessThan(html.indexOf("1 done"));
    // The toggle names the tree it changes.
    const treeId = /<ul id="([^"]+)" role="tree"/.exec(html)?.[1];
    expect(treeId).toBeTruthy();
    expect(html).toContain(`aria-controls="${treeId}"`);
  });

  test("keeps a completed parent visible while its child is still active", () => {
    const parentKey = providerAgentNodeKey("claude-code", "agent_parent");
    const html = renderTree({
      graph: graphOf([
        agentNode({
          key: parentKey,
          agentId: "agent_parent",
          label: "Parent audit",
          status: "completed",
          completedAt: 4_000,
        }),
        agentNode({
          key: providerAgentNodeKey("claude-code", "agent_child"),
          agentId: "agent_child",
          parentKey,
          label: "Live child audit",
        }),
      ]),
    });

    expect(html).toContain("Parent audit");
    expect(html).toContain("Live child audit");
    expect(html).not.toContain('data-testid="work-graph-completed-toggle"');
  });

  test("a blocked node reads as needing a person", () => {
    const blockedKey = providerAgentNodeKey("claude-code", "agent_blocked");
    const html = renderTree({
      graph: graphOf(
        [
          agentNode({
            key: blockedKey,
            agentId: "agent_blocked",
            label: "Apply the migration",
          }),
        ],
        [
          {
            id: "interaction-1",
            nodeKey: blockedKey,
            kind: "approval",
            title: "Approve the write",
            raisedAt: 1_500,
          },
        ],
      ),
    });

    expect(html).toContain('data-work-graph-blocked="true"');
    // The runtime still calls it running; the person is the critical path, so
    // the row wears the needs-you mark the delegation rows give the same node.
    expect(html).toContain('data-state="needs-you"');
    expect(html).toContain('aria-label="Needs you"');
    expect(html).not.toContain('data-state="working"');
  });

  test("an empty graph renders nothing at all", () => {
    const emptyGraph = createWorkGraph({
      turnId: "turn-empty",
      providerId: "codex",
      startedAt: 1_000,
    });

    expect(renderTree({ graph: emptyGraph })).toBe("");
    expect(renderTree({ graph: null })).toBe("");
  });

  test("rides along in the expanded turn activity shelf", () => {
    const graph = graphOf([
      agentNode({
        key: providerAgentNodeKey("claude-code", "agent_shelf"),
        agentId: "agent_shelf",
        label: "Trace the reducer",
      }),
    ]);
    const activity = {
      turnId: "turn-shelf",
      providerId: "claude-code" as const,
      startedAt: 1_000,
      lastEventAt: 2_000,
      stalledAt: null,
      pendingInteraction: null,
      workItemsById: {},
      orderedWorkItemIds: [],
      workGraph: graph,
    };

    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-shelf",
        activity,
        isPlanPreparing: false,
        workItems: [
          {
            id: "agent-shelf",
            kind: "subagent",
            status: "running",
            title: "Trace the reducer",
            toolUseId: "toolu_shelf",
            progressMessages: [],
            startedAt: 1_000,
            updatedAt: 2_000,
          },
        ],
        todos: [],
        workGraph: graph,
        workGraphCapabilities: NO_CAPABILITIES,
        expandedByDefault: true,
      }),
    );

    expect(html).toContain('data-testid="work-graph-tree"');
    expect(html).toContain("Trace the reducer");
    expect(html).not.toContain('data-turn-activity-item-id="work:agent-shelf"');

    // Without a graph the shelf is exactly what it was before the tree existed.
    const withoutGraphHtml = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-shelf",
        activity,
        isPlanPreparing: false,
        workItems: [
          {
            id: "agent-shelf",
            kind: "subagent",
            status: "running",
            title: "Trace the reducer",
            toolUseId: "toolu_shelf",
            progressMessages: [],
            startedAt: 1_000,
            updatedAt: 2_000,
          },
        ],
        todos: [],
        expandedByDefault: true,
      }),
    );
    expect(withoutGraphHtml).not.toContain('data-testid="work-graph-tree"');
    expect(withoutGraphHtml).toContain(
      'data-turn-activity-item-id="work:agent-shelf"',
    );
  });

  test("uses the complete graph counts beyond the flat shelf cap", () => {
    const nodes = Array.from({ length: 16 }, (_, index) =>
      agentNode({
        key: providerAgentNodeKey("claude-code", `agent_${index}`),
        agentId: `agent_${index}`,
        label: `Review module ${index}`,
        status:
          index === 14 ? "failed" : index === 15 ? "completed" : "running",
        ...(index === 15 ? { completedAt: 4_000 } : {}),
      }),
    );
    const graph = graphOf(nodes);
    const html = renderToStaticMarkup(
      createElement(TurnActivitySurface, {
        activeTurnId: "turn-fanout",
        activity: {
          turnId: "turn-fanout",
          providerId: "claude-code",
          startedAt: 1_000,
          lastEventAt: 2_000,
          stalledAt: null,
          pendingInteraction: null,
          workItemsById: {},
          orderedWorkItemIds: [],
        },
        isPlanPreparing: false,
        workItems: Array.from({ length: 12 }, (_, index) => ({
          id: `agent-${index}`,
          kind: "subagent" as const,
          status: "running" as const,
          title: `Review module ${index}`,
          progressMessages: [],
          startedAt: 1_000,
          updatedAt: 2_000,
        })),
        todos: [],
        workGraph: graph,
        workGraphCapabilities: NO_CAPABILITIES,
        expandedByDefault: false,
      }),
    );

    expect(html).toContain("1 failed · 14 running · 1 done");
    expect(html).toContain('aria-label="15 more activities"');
    expect(html).not.toContain(">12 running<");
  });
});
