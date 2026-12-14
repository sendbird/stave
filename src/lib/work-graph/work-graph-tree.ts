import { i18n } from "@/i18n/runtime";
import type { ProviderWorkGraphCapabilities } from "@/lib/providers/provider.types";
import {
  isTerminalWorkGraphStatus,
  type AgentNode,
  type WorkGraph,
} from "./work-graph.types";

/**
 * How the graph reads on a screen: a depth-annotated tree for the Turn Activity
 * surface, a one-line summary for Bridge, and the rule that decides which
 * per-agent controls a node may offer.
 *
 * Pure and React-free on purpose — the ordering, the counts, and above all the
 * control-gating are the parts worth testing without a renderer.
 */

export interface WorkGraphTreeRow {
  key: string;
  depth: number;
  node: AgentNode;
  /** Work items owned by this node, in the order they were first seen. */
  workItemIds: string[];
  /** True while a person is the thing this node is waiting on. */
  blocked: boolean;
  /** True when this node has children, so the row can disclose them. */
  hasChildren: boolean;
}

/**
 * Flatten the graph into display rows.
 *
 * Siblings stay in start order; the tree itself is walked depth-first from the
 * turn root so a child is always adjacent to its parent. Status belongs in the
 * row icon, not in an ordering rule that makes rows jump while someone reads.
 * Two things the walk must not do: recurse into a node twice (a malformed
 * parent chain from a confused provider would otherwise hang the renderer), and
 * drop nodes whose parent never arrived — those are surfaced at the root, since
 * an agent shown in the wrong place is still better than one that vanished.
 */
export function buildWorkGraphTree(graph: WorkGraph): WorkGraphTreeRow[] {
  const childKeysByParent = new Map<string, string[]>();
  for (const key of graph.orderedNodeKeys) {
    const node = graph.nodesByKey[key];
    if (!node || key === graph.rootKey) {
      continue;
    }
    const parentKey =
      node.parentKey && graph.nodesByKey[node.parentKey]
        ? node.parentKey
        : graph.rootKey;
    const siblings = childKeysByParent.get(parentKey);
    if (siblings) {
      siblings.push(key);
    } else {
      childKeysByParent.set(parentKey, [key]);
    }
  }

  const blockedNodeKeys = new Set(
    Object.values(graph.interactionsById)
      .filter((interaction) => !interaction.resolvedAt)
      .map((interaction) => interaction.nodeKey),
  );

  const workItemIdsByNode = new Map<string, string[]>();
  for (const id of graph.orderedWorkItemIds) {
    const item = graph.workItemsById[id];
    if (!item) {
      continue;
    }
    const owned = workItemIdsByNode.get(item.nodeKey);
    if (owned) {
      owned.push(id);
    } else {
      workItemIdsByNode.set(item.nodeKey, [id]);
    }
  }

  const spawnOrder = new Map(
    graph.orderedNodeKeys.map((key, index) => [key, index] as const),
  );
  const rows: WorkGraphTreeRow[] = [];
  const visited = new Set<string>();

  const walk = (key: string, depth: number) => {
    if (visited.has(key)) {
      return;
    }
    visited.add(key);
    const node = graph.nodesByKey[key];
    if (!node) {
      return;
    }
    const children = childKeysByParent.get(key) ?? [];
    if (key !== graph.rootKey) {
      rows.push({
        key,
        depth: depth - 1,
        node,
        workItemIds: workItemIdsByNode.get(key) ?? [],
        blocked: blockedNodeKeys.has(key),
        hasChildren: children.length > 0,
      });
    }
    const sorted = [...children].sort((left, right) => {
      const leftNode = graph.nodesByKey[left];
      const rightNode = graph.nodesByKey[right];
      const byStartedAt =
        (leftNode?.startedAt ?? Number.MAX_SAFE_INTEGER) -
        (rightNode?.startedAt ?? Number.MAX_SAFE_INTEGER);
      if (byStartedAt !== 0) {
        return byStartedAt;
      }
      return (spawnOrder.get(left) ?? 0) - (spawnOrder.get(right) ?? 0);
    });
    for (const childKey of sorted) {
      walk(childKey, depth + 1);
    }
  };

  walk(graph.rootKey, 0);
  // Anything the walk could not reach — a parent cycle the reducer did not get
  // to re-root, or any other malformed chain — is surfaced at the top level
  // rather than dropped: an agent shown in the wrong place is still better
  // than one that vanished from both the tree and the Bridge count.
  for (const key of graph.orderedNodeKeys) {
    if (!visited.has(key) && key !== graph.rootKey) {
      walk(key, 1);
    }
  }
  return rows;
}

export interface WorkGraphSummary {
  /** Agents excluding the turn root. */
  totalCount: number;
  runningCount: number;
  blockedCount: number;
  failedCount: number;
  completedCount: number;
  /** Deepest nesting level present, 0 when the graph is flat. */
  maxDepth: number;
  /** One line for Bridge, e.g. `3 agents · 1 blocked`. */
  label: string;
}

/**
 * The compact Bridge line.
 *
 * Bridge shows many tasks at once, so this deliberately reports only what would
 * make someone open the task: how much is in flight, and whether anything is
 * stuck on them. A blocked agent leads because it is the only state a person
 * can act on from the list.
 */
export interface WorkGraphRowCounts {
  runningCount: number;
  blockedCount: number;
  failedCount: number;
  completedCount: number;
  maxDepth: number;
}

/**
 * How many rows are in flight, stuck on a person, failed, or finished. A
 * blocked row counts as blocked only: the person is its critical path, so it
 * is neither "running" nor anything else.
 */
export function countWorkGraphRows(
  rows: readonly WorkGraphTreeRow[],
): WorkGraphRowCounts {
  let running = 0;
  let blocked = 0;
  let failed = 0;
  let completed = 0;
  let maxDepth = 0;
  for (const row of rows) {
    maxDepth = Math.max(maxDepth, row.depth);
    if (row.blocked) {
      blocked += 1;
      continue;
    }
    if (row.node.status === "failed") {
      failed += 1;
    } else if (isTerminalWorkGraphStatus(row.node.status)) {
      completed += 1;
    } else {
      running += 1;
    }
  }
  return {
    runningCount: running,
    blockedCount: blocked,
    failedCount: failed,
    completedCount: completed,
    maxDepth,
  };
}

/** One node of the agent tree with its children, in display order. */
export interface WorkGraphTreeBranch {
  id: string;
  /** Plain text for typeahead; the row draws its own label. */
  label: string;
  children?: WorkGraphTreeBranch[];
}

/**
 * Nest the depth-first rows back into branches, for a tree widget that walks
 * children itself. Rows arrive with each child right after its parent (see
 * `buildWorkGraphTree`), so a stack of the open ancestors is enough; a depth
 * that skips a level (a parent filtered out) attaches to the deepest open
 * ancestor instead of vanishing.
 */
export function nestWorkGraphTreeRows(
  rows: readonly WorkGraphTreeRow[],
  labelOf: (row: WorkGraphTreeRow) => string,
): WorkGraphTreeBranch[] {
  const roots: WorkGraphTreeBranch[] = [];
  const open: WorkGraphTreeBranch[] = [];
  for (const row of rows) {
    const depth = Math.min(row.depth, open.length);
    open.length = depth;
    const branch: WorkGraphTreeBranch = { id: row.key, label: labelOf(row) };
    const parent = open[depth - 1];
    if (parent) {
      (parent.children ??= []).push(branch);
    } else {
      roots.push(branch);
    }
    open.push(branch);
  }
  return roots;
}

/** Every branch below `branch`, at any depth. */
export function countWorkGraphDescendants(branch: WorkGraphTreeBranch): number {
  let count = 0;
  for (const child of branch.children ?? []) {
    count += 1 + countWorkGraphDescendants(child);
  }
  return count;
}

export function summarizeWorkGraph(graph: WorkGraph): WorkGraphSummary {
  const rows = buildWorkGraphTree(graph);
  const {
    runningCount: running,
    blockedCount: blocked,
    failedCount: failed,
    completedCount: completed,
    maxDepth,
  } = countWorkGraphRows(rows);
  const totalCount = rows.length;
  const parts: string[] = [];
  if (totalCount > 0) {
    parts.push(`${totalCount} ${totalCount === 1 ? "agent" : "agents"}`);
  }
  if (blocked > 0) {
    parts.push(`${blocked} blocked`);
  }
  if (failed > 0) {
    parts.push(`${failed} failed`);
  }
  return {
    totalCount,
    runningCount: running,
    blockedCount: blocked,
    failedCount: failed,
    completedCount: completed,
    maxDepth,
    label: parts.join(" · ") || i18n.t("workspace:workGraphTree.noAgents"),
  };
}

export type WorkGraphControl = "message" | "interrupt" | "stop";

export interface WorkGraphControlAvailability {
  available: WorkGraphControl[];
  /**
   * Why nothing is offered, phrased for a tooltip. Present exactly when
   * `available` is empty, so a disabled control always explains itself instead
   * of leaving the reader to guess whether it is broken.
   */
  reason?: string;
}

/**
 * Which controls this node may offer right now.
 *
 * Three gates, all of which must pass, and each of which fails closed:
 *
 * 1. **Identity.** A node whose identity came from a bare tool call names no
 *    worker to address. Offering it a Stop would either do nothing or cancel
 *    the whole turn — both are worse than no button.
 * 2. **Liveness.** The node must still be present in the turn's live identity
 *    set. A control prepared against an agent that has since exited is the
 *    stale-turn problem Stage F froze identity to prevent, and it is rejected
 *    here rather than at the runtime.
 * 3. **Ownership.** A ledger-owned child is Stave's, not the runtime's: it is a
 *    task with a workspace and a run of its own, steered through the delegated-task
 *    coordinator against the identity Stage F froze. Its controls therefore do
 *    not depend on what the provider can do to its own in-process subagents,
 *    and gating them on a runtime capability would hide a control that works.
 * 4. **Capability.** For a provider-owned agent the runtime must actually
 *    implement per-agent steering. None does today, which is precisely why this
 *    is a declared capability and not an assumption — when one ships, only its
 *    capability flags change.
 */
export function resolveWorkGraphControls(args: {
  node: AgentNode;
  capabilities: ProviderWorkGraphCapabilities;
  /** Agent/delegation identities the turn currently reports as live. */
  liveIdentities: ReadonlySet<string>;
}): WorkGraphControlAvailability {
  const { node, capabilities, liveIdentities } = args;
  if (node.identitySource === "tool-call") {
    return {
      available: [],
      reason:
        i18n.t("workspace:additionalCopy.message40"),
    };
  }
  if (isTerminalWorkGraphStatus(node.status)) {
    return { available: [], reason: i18n.t("workspace:additionalCopy.message41") };
  }
  const identity = node.delegationKey ?? node.agentId;
  if (!identity || !liveIdentities.has(identity)) {
    return {
      available: [],
      reason: i18n.t("workspace:additionalCopy.message42"),
    };
  }
  if (node.identitySource === "ledger") {
    // Stop only: it is the one control that needs nothing from the person
    // beyond the decision. A follow-up is a prompt, and the delegated task row
    // below already owns the composer for writing one.
    return { available: ["stop"] };
  }
  const available: WorkGraphControl[] = [];
  if (capabilities.message) {
    available.push("message");
  }
  if (capabilities.interrupt) {
    available.push("interrupt");
  }
  if (capabilities.stop) {
    available.push("stop");
  }
  if (available.length === 0) {
    return {
      available,
      reason: i18n.t("workspace:additionalCopy.message43"),
    };
  }
  return { available };
}

/**
 * The identities a turn currently has running.
 *
 * Derived from the graph rather than tracked separately so the liveness check
 * and the rendered tree can never disagree — a node the tree draws as finished
 * is, by construction, absent here.
 */
export function collectLiveWorkGraphIdentities(graph: WorkGraph) {
  const live = new Set<string>();
  for (const key of graph.orderedNodeKeys) {
    const node = graph.nodesByKey[key];
    if (!node || key === graph.rootKey) {
      continue;
    }
    if (isTerminalWorkGraphStatus(node.status)) {
      continue;
    }
    const identity = node.delegationKey ?? node.agentId;
    if (identity) {
      live.add(identity);
    }
  }
  return live;
}

/** Translate generated fallback labels when presenting a saved graph, without mutating its identities. */
export function getWorkGraphFallbackLabel(value: string): string {
  switch (value) {
    case "Agent": return i18n.t("workspace:workGraph.unnamedAgent");
    case "This turn": return i18n.t("workspace:workGraphReducer.thisTurn");
    case "Delegated work": return i18n.t("workspace:workGraphReducer.delegatedWork");
    case "Approval needed": return i18n.t("workspace:workGraphReducer.approvalNeeded");
    case "Question for you": return i18n.t("workspace:workGraphReducer.questionForYou");
    default: return value;
  }
}
