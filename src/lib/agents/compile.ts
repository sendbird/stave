import { i18n } from "@/i18n/runtime";
import type { ProviderId } from "@/lib/providers/provider.types";
import type { DelegateTaskArgs } from "@/lib/runs/delegated-task";
import type { NativeSubagentDefinition } from "./native-subagents";
import type { TaskClass } from "@/lib/providers/auto-routing-profile";
import { agentPermissionSupport } from "./permission";
import {
  AGENT_ROLE_LABELS,
  isUsableAs,
  type AgentConfig,
  type AgentPermission,
  type AgentPreferredProvider,
  type AgentRole,
  type AgentWorkspace,
} from "./schema";

/**
 * Compiles an agent snapshot into the start options the existing executors
 * already accept. It adds no execution path of its own: a main-agent turn, a
 * delegated task and an in-turn subagent run where they always run.
 *
 * Pure and deterministic. A limit a provider cannot enforce is never dropped
 * silently: it is written into the instructions and reported as `instructed`
 * (or `unavailable`) so the editor and the assign sheet can say so.
 */

/** UI: Enforced / Asked in instructions / Not available. */
export type AgentSupportLevel = "enforced" | "instructed" | "unavailable";

export interface AgentSupportEntry {
  field: "instructions" | "tools" | "model" | "permission";
  level: AgentSupportLevel;
  reason?: string;
}

/** UI: "Version used". The content hash identifies which version ran. */
export interface AgentSnapshot {
  agentConfigId: string;
  contentHash: string;
  agent: AgentConfig;
}

export type AgentModelResolution =
  | { source: "fixed"; model?: string; effort?: string }
  | { source: "auto-routing"; taskClass?: TaskClass; preferredProvider?: AgentPreferredProvider }
  | { source: "provider-mismatch"; requestedProviderId: ProviderId };

/** UI: "What it received". */
export interface AgentReceivedInstruction {
  sourceId: string;
  kind: "agent" | "skill" | "standards";
  hash?: string;
  included: boolean;
  reason?: string;
}

interface CompiledBase {
  agentConfigId: string;
  contentHash: string;
  providerId: ProviderId;
  role: AgentRole;
  model: AgentModelResolution;
  permission: AgentPermission;
  workspace: AgentWorkspace;
  support: AgentSupportEntry[];
  received: AgentReceivedInstruction[];
}

export interface CompiledPrimary extends CompiledBase {
  role: "primary";
  /** Instructions for the provider's system/developer channel. */
  instructions: string;
  /** Instructions to prepend to the first message when no channel exists. */
  promptPreamble?: string;
  disallowedTools?: string[];
  skills: string[];
}

export interface CompiledDelegate extends CompiledBase {
  role: "delegate";
  delegate: Pick<DelegateTaskArgs, "providerId" | "permissionProfile"> & {
    model?: string;
    effort?: DelegateTaskArgs["effort"];
    workspaceMode: AgentWorkspace;
  };
  /** Prepended to the delegation prompt; delegated tasks have no system channel. */
  promptPreamble: string;
}

export interface CompiledWorker extends CompiledBase {
  role: "worker";
  /** The in-turn subagent definition the lead's provider registers. */
  subagent: NativeSubagentDefinition;
}

export type CompiledAgent = CompiledPrimary | CompiledDelegate | CompiledWorker;

export type CompileAgentResult =
  | { ok: true; compiled: CompiledAgent }
  | { ok: false; code: "role-not-allowed" | "provider-unavailable" | "archived"; message: string };

const DELEGATE_PROVIDERS: readonly ProviderId[] = ["claude-code", "codex"];
const SYSTEM_CHANNEL_PROVIDERS: readonly ProviderId[] = ["claude-code", "codex"];

/* -------------------------------------------------------------------------- */
/* Snapshot                                                                   */
/* -------------------------------------------------------------------------- */

/** JSON with object keys sorted and undefined entries left out, so key order never makes two equal values differ. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(",")}}`;
}

/**
 * FNV-1a 64-bit over the UTF-16 code units of the stable JSON form. This is an
 * identity for "which version ran", not a security digest.
 */
export function hashAgentContent(value: unknown): string {
  const text = stableStringify(value);
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * prime) & mask;
  }
  return `fnv1a64:${hash.toString(16).padStart(16, "0")}`;
}

/** Content that decides behaviour; `archived` and `concurrency` do not. */
function behaviouralContent(agent: AgentConfig) {
  const { archived: _archived, concurrency: _concurrency, ...content } = agent;
  return content;
}

/**
 * The key an "edited since this task started" check compares: the behavioural
 * content without `appearance`, since a colour or an icon does not change what
 * the agent does. Compute it from both the assignment's saved agent copy and
 * the current agent, never compare it with a stored `contentHash`.
 *
 * It is deliberately not the snapshot hash. `contentHash` stays exactly as
 * stored: a task turn recompiles its saved agent and refuses to run unless the
 * result reproduces the saved hash (`task-agent-turn.ts`), and saved
 * snapshots of agents with a chosen colour already include it.
 */
export function agentEditKey(agent: AgentConfig): string {
  const { appearance: _appearance, ...content } = behaviouralContent(agent);
  return hashAgentContent(content);
}

export function snapshotAgent(agent: AgentConfig): AgentSnapshot {
  const copy = structuredClone(agent);
  return {
    agentConfigId: agent.id,
    contentHash: hashAgentContent(behaviouralContent(copy)),
    agent: copy,
  };
}

/* -------------------------------------------------------------------------- */
/* Compile                                                                    */
/* -------------------------------------------------------------------------- */

function resolveModel(agent: AgentConfig, providerId: ProviderId): AgentModelResolution {
  if (agent.model.mode === "auto") {
    return {
      source: "auto-routing",
      taskClass: agent.model.taskClass,
      ...(agent.model.preferredProvider ? { preferredProvider: agent.model.preferredProvider } : {}),
    };
  }
  if (agent.model.providerId !== providerId) {
    return { source: "provider-mismatch", requestedProviderId: agent.model.providerId };
  }
  return { source: "fixed", model: agent.model.model, effort: agent.model.effort };
}

function modelSupport(model: AgentModelResolution): AgentSupportEntry {
  if (model.source === "provider-mismatch") {
    return {
      field: "model",
      level: "unavailable",
      reason: i18n.t("agents:compile.extraCopy350", { value1: model.requestedProviderId }),
    };
  }
  return { field: "model", level: "enforced" };
}

/**
 * Which tool limits the runtime enforces, per role:
 * - worker: the allowlist, which Claude enforces on an in-turn subagent.
 * - primary: the denylist on Claude (`claudeDisallowedTools`); nothing else.
 * - delegate: nothing; delegated tasks take no per-task tool list.
 * Anything not enforced is stated in the instructions and reported here.
 */
function toolSupport(agent: AgentConfig, providerId: ProviderId, role: AgentRole): AgentSupportEntry | null {
  const hasAllow = (agent.tools.allow?.length ?? 0) > 0;
  const hasDeny = (agent.tools.deny?.length ?? 0) > 0;
  if (!hasAllow && !hasDeny) return null;
  const enforced =
    role === "worker"
      ? providerId === "claude-code" && !hasDeny
      : role === "primary"
        ? providerId === "claude-code" && !hasAllow
        : false;
  if (enforced) return { field: "tools", level: "enforced" };
  return {
    field: "tools",
    level: "instructed",
    reason: i18n.t("agents:compile.extraCopy351"),
  };
}

function instructionsSupport(providerId: ProviderId, role: AgentRole): AgentSupportEntry {
  if (role === "delegate") {
    return {
      field: "instructions",
      level: "instructed",
      reason: i18n.t("agents:compile.extraCopy352"),
    };
  }
  if (role === "primary" && !SYSTEM_CHANNEL_PROVIDERS.includes(providerId)) {
    return {
      field: "instructions",
      level: "instructed",
      reason: i18n.t("agents:compile.extraCopy353"),
    };
  }
  return { field: "instructions", level: "enforced" };
}

function toolLimitSentence(agent: AgentConfig): string | null {
  const parts: string[] = [];
  if (agent.tools.allow?.length) parts.push(`Only use these tools: ${agent.tools.allow.join(", ")}.`);
  if (agent.tools.deny?.length) parts.push(`Do not use these tools: ${agent.tools.deny.join(", ")}.`);
  return parts.length ? parts.join(" ") : null;
}

/**
 * A helper (an in-turn subagent or a delegated task) has no run to drive its
 * workflow stage by stage, so its AI stages are written as an ordered list.
 * Stave action stages are left to the run that owns publishing.
 */
function workflowSentence(agent: AgentConfig): string | null {
  const stages = (agent.workflow ?? []).filter((stage) => stage.kind === "ai");
  if (stages.length < 2) return null;
  return [
    "Work in these stages, in order:",
    ...stages.map((stage, index) => `${index + 1}. ${stage.title}: ${stage.instruction} Done when: ${stage.doneWhen}`),
  ].join("\n");
}

function renderInstructions(
  agent: AgentConfig,
  includeToolSentence: boolean,
  standards?: string,
  includeWorkflow = false,
): string {
  const lines = [`# Agent: ${agent.name}`, agent.instructions];
  const workflow = includeWorkflow ? workflowSentence(agent) : null;
  if (workflow) lines.push(workflow);
  // The user's own standards follow the agent's instructions and never replace them.
  if (standards) lines.push(`## My standards\n\n${standards}`);
  if (includeToolSentence) {
    const sentence = toolLimitSentence(agent);
    if (sentence) lines.push(sentence);
  }
  if (agent.permission === "read-only") {
    lines.push("Do not modify files.");
  }
  lines.push(`Report with these sections: ${agent.report.join(", ")}.`);
  return lines.join("\n\n");
}

function toDelegatePermission(permission: AgentPermission): DelegateTaskArgs["permissionProfile"] {
  // Read-only maps to the most restrictive delegated profile.
  return permission === "read-only" ? "manual" : permission;
}

function toDelegateEffort(effort: string | undefined): DelegateTaskArgs["effort"] | undefined {
  return effort === "low" || effort === "medium" || effort === "high" || effort === "xhigh" || effort === "max" || effort === "ultra"
    ? effort
    : undefined;
}

export function compileAgent(args: {
  snapshot: AgentSnapshot;
  role: AgentRole;
  providerId: ProviderId;
  /** The user's "My standards" for this run; not part of the agent's version. */
  standards?: string;
}): CompileAgentResult {
  const { snapshot, role, providerId } = args;
  const standards = args.standards?.trim() || undefined;
  const { agent } = snapshot;

  if (agent.archived) {
    return { ok: false, code: "archived", message: i18n.t("agents:compile.message", { value1: agent.name }) };
  }
  if (!isUsableAs(agent, role)) {
    return {
      ok: false,
      code: "role-not-allowed",
      message: i18n.t("agents:compile.message2", { value1: agent.name, value2: AGENT_ROLE_LABELS[role].toLowerCase() }),
    };
  }
  if (role === "delegate" && !DELEGATE_PROVIDERS.includes(providerId)) {
    return {
      ok: false,
      code: "provider-unavailable",
      message: i18n.t("agents:compile.message3", { value1: DELEGATE_PROVIDERS.join(" or "), value2: providerId }),
    };
  }

  const model = resolveModel(agent, providerId);
  const tools = toolSupport(agent, providerId, role);
  const permissionLevel = role === "primary" && agent.permission === "read-only" ? agentPermissionSupport(agent.permission, providerId) : null;
  const support: AgentSupportEntry[] = [
    instructionsSupport(providerId, role),
    modelSupport(model),
    ...(tools ? [tools] : []),
    ...(permissionLevel
      ? [
          {
            field: "permission" as const,
            level: permissionLevel,
            ...(permissionLevel === "instructed" ? { reason: i18n.t("agents:compile.extraCopy360") } : {}),
          },
        ]
      : []),
  ];
  const received: AgentReceivedInstruction[] = [
    { sourceId: `agent:${agent.id}`, kind: "agent", hash: snapshot.contentHash, included: true },
    // Preset skill names are metadata. No role injects their contents here.
    ...agent.skills.map((skill) => ({ sourceId: `skill:${skill}`, kind: "skill" as const, included: false })),
    ...(standards
      ? [{ sourceId: "standards", kind: "standards" as const, hash: hashAgentContent(standards), included: true }]
      : []),
  ];
  const base = {
    agentConfigId: agent.id,
    contentHash: snapshot.contentHash,
    providerId,
    model,
    permission: agent.permission,
    workspace: agent.workspace,
    support,
    received,
  };
  const toolsInstructed = tools?.level === "instructed";
  const fixed = model.source === "fixed" ? model : null;

  if (role === "worker") {
    const subagent: NativeSubagentDefinition = {
      name: agent.id,
      label: agent.name,
      description: agent.description,
      instructions: renderInstructions(agent, toolsInstructed, standards, true),
      ...(agent.tools.allow ? { tools: [...agent.tools.allow] } : {}),
      ...(agent.tools.maxTurns ? { maxTurns: agent.tools.maxTurns } : {}),
      ...(fixed?.model ? { model: fixed.model } : {}),
      ...(fixed?.effort ? { effort: fixed.effort } : {}),
    };
    return { ok: true, compiled: { ...base, role, subagent } };
  }

  if (role === "delegate") {
    return {
      ok: true,
      compiled: {
        ...base,
        role,
        delegate: {
          providerId: providerId as DelegateTaskArgs["providerId"],
          permissionProfile: toDelegatePermission(agent.permission),
          ...(fixed?.model ? { model: fixed.model } : {}),
          ...(fixed ? { effort: toDelegateEffort(fixed.effort) } : {}),
          workspaceMode: agent.workspace,
        },
        promptPreamble: renderInstructions(agent, true, standards, true),
      },
    };
  }

  const hasChannel = SYSTEM_CHANNEL_PROVIDERS.includes(providerId);
  const rendered = renderInstructions(agent, toolsInstructed || !hasChannel, standards);
  return {
    ok: true,
    compiled: {
      ...base,
      role: "primary",
      instructions: rendered,
      ...(hasChannel ? {} : { promptPreamble: rendered }),
      ...(providerId === "claude-code" && agent.tools.deny?.length ? { disallowedTools: [...agent.tools.deny] } : {}),
      skills: [...agent.skills],
    },
  };
}
