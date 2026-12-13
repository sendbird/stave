import { i18n } from "@/i18n/runtime";
import type { DelegateTaskArgs, DelegatedTaskAccess, DelegatedTaskWorkspaceStrategy } from "@/lib/runs/delegated-task";
import { compileAgent, snapshotAgent, type AgentSnapshot } from "./compile";
import type { AgentConfig, AgentPermission, AgentWorkspace } from "./schema";
import { REVIEW_AGENT_ID, resolveReviewBeforeDone } from "./review-before-done";

/**
 * Delegating to an agent (`DelegateTaskArgs.agentConfigId`): the agent's
 * compiled delegate options are applied to the request before the coordinator
 * sees it, so the ledger, identity and retry rules stay exactly as they are.
 *
 * Refused, never silently changed, when:
 * - an allowed-agents list applies (a project's Agents) and the agent is not on it;
 * - the delegating task's own agent lists who it can call and the agent is not on it;
 * - the agent cannot be a delegated task on the requested provider;
 * - the agent pins a model on a provider other than the one requested;
 * - no host delegation authority is supplied and the direct permission ceiling would be widened.
 *
 * Otherwise the narrower of the request and the agent wins: the permission
 * profile, and the agent's instructions go ahead of the prompt.
 */

type Profile = "auto" | "guided" | "manual";
const PROFILE_RANK: Readonly<Record<Profile, number>> = {
  manual: 0,
  guided: 1,
  auto: 2,
};

/**
 * The agents a task running as `agent` may call: its "Can call" list plus the
 * agents its own workflow names for a stage, and the Reviewer when its runs
 * end with a review (`review-before-done.ts`), since a stage done by another
 * agent cannot run otherwise. Null when the list is absent (any agent).
 * Permission ceilings still apply to every delegation.
 */
export function agentCallableIds(agent: Pick<AgentConfig, "canCall" | "workflow"> & Partial<Pick<AgentConfig, "permission" | "reviewBeforeDone">>): string[] | null {
  if (!agent.canCall) return null;
  const stageAgents = (agent.workflow ?? []).flatMap((stage) => stage.kind === "ai" && stage.agentConfigId ? [stage.agentConfigId] : []);
  const reviewer = resolveReviewBeforeDone(agent) === "off" ? [] : [REVIEW_AGENT_ID];
  return [...new Set([...agent.canCall, ...stageAgents, ...reviewer])];
}

/** The widest delegated profile a task running as an agent may hand out. */
export function delegateCeiling(permission: AgentPermission): Profile {
  return permission === "read-only" ? "manual" : permission;
}

/**
 * Whether a delegated profile would run with more permission than a task
 * running as an agent with `parentPermission` may hand out.
 */
export function exceedsDelegateCeiling(profile: Profile, parentPermission: AgentPermission): boolean {
  return PROFILE_RANK[profile] > PROFILE_RANK[delegateCeiling(parentPermission)];
}

function narrower(a: Profile, b: Profile): Profile {
  return PROFILE_RANK[a] <= PROFILE_RANK[b] ? a : b;
}

/**
 * Where a delegated task runs when the caller did not name a workspace.
 *
 * An explicit workspace always wins. A read-only child, or one pinned to the
 * commit checked out here (`expectedHead`), runs in this workspace whatever
 * the agent says. Otherwise the agent's own workspace setting decides, so an
 * agent that works on the change already in this workspace (Shipper) is not
 * sent to a fresh worktree that lacks it. With no agent, or an agent that
 * works in its own worktree, a writer gets a new worktree.
 */
export function resolveAgentDelegationWorkspace(input: {
  requested?: DelegatedTaskWorkspaceStrategy;
  access?: DelegatedTaskAccess;
  expectedHead?: string;
  agentWorkspace?: AgentWorkspace | null;
  /** Name for the new worktree when one is created. */
  newWorktreeName: string;
}): DelegatedTaskWorkspaceStrategy {
  if (input.requested) return input.requested;
  if (input.access === "read-only" || input.expectedHead || input.agentWorkspace === "same-workspace")
    return { mode: "same-workspace" };
  return { mode: "new-worktree", name: input.newWorktreeName.slice(0, 120) };
}

export type AgentDelegationResult =
  | {
      ok: true;
      args: DelegateTaskArgs;
      snapshot: AgentSnapshot;
      /** The agent's own workspace setting, for {@link resolveAgentDelegationWorkspace}. */
      workspaceMode: AgentWorkspace;
    }
  | {
      ok: false;
      code: "not-allowed" | "not-a-delegate" | "provider-mismatch" | "widens-permission";
      message: string;
    };

export function applyAgentToDelegation(input: {
  args: DelegateTaskArgs;
  agent: AgentConfig;
  /** Direct permission fallback when the caller supplies no host Can call authority. */
  parentPermission?: AgentPermission | null;
  /** The delegating task's own agent's "Can call"; null or absent allows any agent. */
  parentCanCall?: readonly string[] | null;
  /** The user's standards, added after the agent's instructions. */
  standards?: string;
}): AgentDelegationResult {
  const { args, agent } = input;
  if (input.parentCanCall && !input.parentCanCall.includes(agent.id)) {
    return {
      ok: false,
      code: "not-allowed",
      message: input.parentCanCall.length
        ? i18n.t("agents:delegate.message", { value1: agent.name, value2: input.parentCanCall.join(", ") })
        : i18n.t("agents:delegate.message2"),
    };
  }
  const snapshot = snapshotAgent(agent);
  const compiled = compileAgent({
    snapshot,
    role: "delegate",
    providerId: args.providerId,
    ...(input.standards ? { standards: input.standards } : {}),
  });
  if (!compiled.ok)
    return { ok: false, code: "not-a-delegate", message: compiled.message };
  if (compiled.compiled.role !== "delegate") {
    return {
      ok: false,
      code: "not-a-delegate",
      message: i18n.t("agents:delegate.message3", { value1: agent.name }),
    };
  }
  const delegate = compiled.compiled;
  // A pinned model runs on its own provider or not at all. The tool path
  // resolves the provider from the agent first, so reaching this means a
  // caller named the other one.
  if (delegate.model.source === "provider-mismatch") {
    return {
      ok: false,
      code: "provider-mismatch",
      message: i18n.t("agents:delegate.providerMismatch", {
        value1: agent.name,
        value2: delegate.model.requestedProviderId,
        value3: args.providerId,
      }),
    };
  }
  const profile = narrower(
    args.permissionProfile === undefined || args.permissionProfile === "inherit"
      ? "auto"
      : args.permissionProfile,
    delegate.delegate.permissionProfile === "manual"
      ? "manual"
      : delegate.delegate.permissionProfile === "guided"
        ? "guided"
        : "auto",
  );
  if (
    input.parentCanCall === undefined &&
    input.parentPermission &&
    exceedsDelegateCeiling(profile, input.parentPermission)
  ) {
    return {
      ok: false,
      code: "widens-permission",
      message: i18n.t("agents:delegate.message4", { value1: input.parentPermission, value2: agent.name, value3: profile }),
    };
  }
  const fixedModel = delegate.delegate.model;
  return {
    ok: true,
    snapshot,
    workspaceMode: delegate.delegate.workspaceMode,
    args: {
      ...args,
      permissionProfile: profile,
      // A model the agent fixes wins, as it does when assigning.
      ...(fixedModel ? { model: fixedModel } : {}),
      ...(fixedModel && delegate.delegate.effort
        ? { effort: delegate.delegate.effort }
        : {}),
      title: args.title ?? agent.name,
      prompt: `${delegate.promptPreamble}\n\n---\n\n${args.prompt}`,
    },
  };
}
