import {
  splitDelegationSettingsSync,
  permissionOptions,
  resolveDelegationPermissionPolicy,
  type DelegationAccess,
  type DelegationPermissionPolicy,
} from "../../src/lib/runs/delegation-policy";
import { autonomyOfOptions, isAgentModeOptions, resolveTurnPolicy } from "../../src/lib/policy/turn-policy";
import { ensureHostServicePersistenceReady } from "./persistence";
import { readDelegationStrengths } from "../../src/lib/providers/provider-strength-presets";
import { setTaskPermissionObserver } from "../providers/runtime";
import { randomBytes } from "node:crypto";
import { currentProviderAccountId } from "../provider-accounts/runtime-scope";
import { resolveCallerGrant, setCallerGrantSecretSource, type CallerGrant } from "../providers/caller-grants";
import { TARS_REVIEWER_AGENT_ID, tarsExecutionCheckoutOf, withTarsReviewerCheckCommands } from "./tars-check-commands";

export function registerDelegationPolicyObserver() {
  setCallerGrantSecretSource(() =>
    ensureHostServicePersistenceReady().delegationPolicies.loadOrCreateCallerGrantSecret(
      () => randomBytes(32).toString("hex"),
    ),
  );
  setTaskPermissionObserver(({ taskId, providerId, options }) => {
    const store = ensureHostServicePersistenceReady().delegationPolicies;
    store.saveEffective(taskId, providerId, options);
    store.saveTaskAccounts(taskId, { claudeAccountProfileId: options.claudeAccountProfileId ?? currentProviderAccountId("claude-code"), codexAccountProfileId: options.codexAccountProfileId ?? currentProviderAccountId("codex") });
  });
}
export function syncDelegationPermissionSettings(raw: unknown) {
  const { permissions, responseStyle } = splitDelegationSettingsSync(raw);
  const store = ensureHostServicePersistenceReady().delegationPolicies;
  store.saveSettings(permissions);
  if (responseStyle !== undefined) store.saveResponseStyle(responseStyle);
  return { ok: true };
}
export function resolveHostDelegationPolicy(args: {
  parentTaskId: string;
  delegatedTaskId: string;
  providerId: "claude-code" | "codex";
  permissionProfile?: "inherit" | "auto" | "guided" | "manual";
  access?: DelegationAccess;
  requestedProfile?: "inherit" | "auto" | "guided" | "manual";
  permissionCeiling?: import("../../src/lib/agents/schema").AgentPermission;
  /** The saved agent the helper runs as, when the caller named one. */
  agentConfigId?: string;
}): DelegationPermissionPolicy {
  const persistence = ensureHostServicePersistenceReady();
  const store = persistence.delegationPolicies;
  const parent = store.loadEffective(args.parentTaskId);
  // A delegated Agent's saved permission matters only when it is read only;
  // any other value is full access, so it no longer lowers the helper.
  const readOnlyAgent = args.permissionCeiling === "read-only";
  const recorded = store.loadTask(args.delegatedTaskId);
  const policy = helperAutonomyPolicy(args.providerId, parent, args.permissionProfile, resolveDelegationPermissionPolicy({
    providerId: args.providerId,
    permissionProfile: args.permissionProfile,
    access: readOnlyAgent ? "read-only" : args.access,
    requestedProfile: args.requestedProfile,
    parent,
    settings: store.loadSettings()?.[args.providerId],
    recorded,
  }));
  // A Tars run's read-only reviewer may run the repository's check commands (D6); nothing else changes.
  const checked = withTarsReviewerCheckCommands(policy, { agentConfigId: args.agentConfigId, pinned: recorded ? recorded.options.claudeAllowedTools ?? [] : null,
    checkout: args.agentConfigId === TARS_REVIEWER_AGENT_ID && policy.access === "read-only"
      ? tarsExecutionCheckoutOf(args.parentTaskId, persistence.tars.snapshot().responsibilities, persistence.loadRepositoryRegistry()) : null });
  // The first admission pins this policy; later starts may only narrow it.
  store.saveTask(args.delegatedTaskId, checked);
  return checked;
}

/**
 * A helper takes its parent's autonomy, never more. A same-provider helper
 * already inherits the parent's resolved options; one on the other provider
 * starts from the user's settings there, so an autonomous parent lifts it to
 * that provider's prompt-free options. A profile the caller narrowed to
 * (`manual`/`guided`) and a read-only helper are left as resolved. A helper
 * of an Agent-mode parent is marked Agent mode on either provider, so it runs
 * the same guardrails.
 */
export function helperAutonomyPolicy(
  providerId: "claude-code" | "codex",
  parent: { providerId: "claude-code" | "codex"; options: Record<string, unknown> } | null | undefined,
  profile: "inherit" | "auto" | "guided" | "manual" | undefined,
  policy: DelegationPermissionPolicy,
): DelegationPermissionPolicy {
  if (!parent || policy.access === "read-only") return policy;
  // An Agent-mode parent's guardrails follow the helper onto either provider.
  const marker = providerId === "claude-code" ? { claudeAgentTurn: true } : { codexAgentTurn: true };
  const marked = isAgentModeOptions(parent.options) && !isAgentModeOptions(policy.options)
    ? { ...policy, options: permissionOptions(providerId, { ...policy.options, ...marker }) } : policy;
  // Restart resolution already intersected the saved cap with current settings.
  // Keep inherited guardrails, but never lift that intersection back to auto.
  return marked.source === "recorded-delegation" ? marked : liftHelperAutonomy(providerId, parent, profile, marked);
}

function liftHelperAutonomy(
  providerId: "claude-code" | "codex",
  parent: { providerId: "claude-code" | "codex"; options: Record<string, unknown> },
  profile: "inherit" | "auto" | "guided" | "manual" | undefined,
  policy: DelegationPermissionPolicy,
): DelegationPermissionPolicy {
  if (profile === "manual" || profile === "guided") return policy;
  const lifted = resolveTurnPolicy({
    providerId, options: policy.options, root: "",
    actor: { kind: "helper", parent: autonomyOfOptions(parent.providerId, parent.options), access: "inherit" },
  });
  return lifted.autonomy === "autonomous"
    ? { ...policy, options: permissionOptions(providerId, { ...policy.options, ...lifted.options }) }
    : policy;
}

/**
 * What a delegation the model leaves unspecified falls back to: the provider
 * and effort of the parent's latest turn. Null when the parent never ran a
 * Claude or Codex turn here, so the caller has to name a provider.
 */
export function resolveHostDelegationDefaults(args: { parentTaskId: string }) {
  return ensureHostServicePersistenceReady().delegationPolicies.loadParentTurnDefaults(
    args.parentTaskId,
  );
}

/**
 * The Provider strengths table a delegation may follow, from the Stave Auto
 * settings the renderer syncs here; null unless Auto and the table are on.
 */
export function resolveHostDelegationStrengths() {
  return readDelegationStrengths(
    ensureHostServicePersistenceReady().delegationPolicies.loadRouteSettings(),
  );
}

/** The calling task and turn behind a Local MCP caller key; null once the turn ended. */
export function resolveHostCallerGrant(args: { callerKey: string }): CallerGrant | null {
  return resolveCallerGrant(args.callerKey);
}
