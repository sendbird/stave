import { readAdaptiveObservations } from "../../providers/adaptive-observations";
import { collectProviderAccountUsageWindows, resolveAccountUsageBlock } from "../../../src/lib/providers/account-usage-block";
import { DEFAULT_CLAUDE_OPUS_MODEL, DEFAULT_CODEX_MODEL, getSdkModelOptions } from "../../../src/lib/providers/model-catalog";
import { selectedProviderAccount, type ProviderAccountSelection } from "../../../src/lib/providers/provider-account-selection";
import type { RateLimitsSnapshotResponse } from "../../../src/lib/providers/provider.types";
import {
  PROVIDER_USAGE_CRITICAL_PERCENT,
  PROVIDER_USAGE_LOW_PERCENT,
  TEAM_PROVIDERS,
  type ProviderUsageSummary,
  type TeamProviderId,
} from "../../../src/lib/agent-runs/provider-usage";

/**
 * Account-wide windows only. A model with a window of its own (Claude's Fable
 * weekly, for one) is listed under `exhaustedModels` instead; counting it here
 * would mark the whole provider exhausted while its other models still run.
 */
const ACCOUNT_WIDE_MODEL: Readonly<Record<TeamProviderId, string>> = {
  "claude-code": DEFAULT_CLAUDE_OPUS_MODEL,
  codex: DEFAULT_CODEX_MODEL,
};

type UsageObservation = { snapshot: RateLimitsSnapshotResponse; metadata: { observedAt: string; observedWindowIds?: string[] } } | null;

function isoFromEpochSeconds(seconds: number | null): string | undefined {
  return seconds != null && Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : undefined;
}

/**
 * Summarizes one provider's cached observation. Exhaustion follows the same
 * rule as the send guard (`resolveAccountUsageBlock`); a window whose reset has
 * passed no longer counts toward the percentage.
 */
export function summarizeProviderUsage(args: { providerId: TeamProviderId; observation: UsageObservation; now: number }): ProviderUsageSummary {
  if (!args.observation) return { status: "unknown" };
  const { snapshot, metadata } = args.observation;
  const providerId = args.providerId;
  const accountModel = ACCOUNT_WIDE_MODEL[providerId];
  const provenance = { observedAt: metadata.observedAt, ...(metadata.observedWindowIds?.length ? { partial: true as const } : {}) };
  const windows = collectProviderAccountUsageWindows({ providerId, model: accountModel, snapshot });
  if (windows === null) return { status: "unknown", ...provenance };
  const block = resolveAccountUsageBlock({ providerId, model: accountModel, snapshot, now: args.now });
  if (block) {
    const resetsAt = isoFromEpochSeconds(block.resetsAt);
    return { status: "exhausted", usedPercent: Math.round(Math.min(100, Math.max(0, block.usedPercent))), ...(resetsAt ? { resetsAt } : {}), ...provenance };
  }
  // A model-scoped limit (Claude's Fable weekly) is reported even when the
  // account-wide windows are missing, so a run never routes to a used-up model.
  const exhaustedModels: string[] = [];
  const exhaustedModelResetsAt: Record<string, string> = {};
  for (const model of getSdkModelOptions({ providerId })) {
    if (model === accountModel) continue;
    const modelBlock = resolveAccountUsageBlock({ providerId, model, snapshot, now: args.now });
    if (!modelBlock) continue;
    exhaustedModels.push(model);
    const resetsAt = isoFromEpochSeconds(modelBlock.resetsAt);
    if (resetsAt) exhaustedModelResetsAt[model] = resetsAt;
  }
  const modelUsage = {
    ...(exhaustedModels.length ? { exhaustedModels } : {}),
    ...(Object.keys(exhaustedModelResetsAt).length ? { exhaustedModelResetsAt } : {}),
  };
  const live = windows.filter((window) =>
    Number.isFinite(window.usedPercent) && (window.resetsAt == null || !Number.isFinite(window.resetsAt) || window.resetsAt * 1000 > args.now));
  if (!live.length) return { status: "unknown", ...provenance, ...modelUsage };
  const tightest = [...live].sort((left, right) => right.usedPercent - left.usedPercent)[0]!;
  const usedPercent = Math.round(Math.min(100, Math.max(0, tightest.usedPercent)));
  const resetsAt = isoFromEpochSeconds(tightest.resetsAt);
  return {
    status: usedPercent >= PROVIDER_USAGE_CRITICAL_PERCENT ? "critical" : usedPercent >= PROVIDER_USAGE_LOW_PERCENT ? "low" : "headroom",
    usedPercent,
    ...(resetsAt ? { resetsAt } : {}),
    ...provenance,
    ...modelUsage,
  };
}

/**
 * Both providers' usage for the accounts this run and its helpers use, from
 * observations Stave already holds: no read is made for it. A provider Stave
 * has not read recently is `unknown`.
 */
export function readTeamProviderUsage(args: {
  accounts: ProviderAccountSelection;
  /** The account the run itself is on now, after any pool switch. */
  runAccount?: { providerId: TeamProviderId; accountProfileId: string };
  now: number;
  read?: typeof readAdaptiveObservations;
}): Record<TeamProviderId, ProviderUsageSummary> {
  const read = args.read ?? readAdaptiveObservations;
  const entries = TEAM_PROVIDERS.map((providerId) => {
    const accountId = args.runAccount?.providerId === providerId
      ? args.runAccount.accountProfileId
      : selectedProviderAccount(providerId, args.accounts);
    return [providerId, summarizeProviderUsage({ providerId, observation: read(providerId, accountId, args.now).quota, now: args.now })] as const;
  });
  return Object.fromEntries(entries) as Record<TeamProviderId, ProviderUsageSummary>;
}
