import { addUsageMetrics, emptyUsageMetrics, usageBucketKey, type QuotaObservation, type UsageStatisticsArgs,
  type UsageStatisticsReport, type UsageTurn } from "@/lib/providers/usage-statistics";
import type { ProviderAccountProfile } from "@/lib/providers/provider-accounts";
import { DAILY_LIMIT_PROVIDERS, dailyLimitReached, dailyUsageWindow, type DailyUsageReport } from "@/lib/usage/daily-limit";

export const USAGE_PREVIEW_NOW = Date.parse("2026-10-04T09:00:00.000Z");
export const USAGE_PREVIEW_PROFILES: ProviderAccountProfile[] = [
  { providerId: "claude-code", id: "system-default", label: "System default", kind: "system" },
  { providerId: "claude-code", id: "e1c06d30-cf21-4362-887a-5679b9fdfae1", label: "Work · 제품 개발 계정", kind: "managed" },
  { providerId: "codex", id: "system-default", label: "System default", kind: "system" },
  { providerId: "codex", id: "e1c06d30-cf21-4362-887a-5679b9fdfae2", label: "Personal", kind: "managed" },
];

export function usagePreviewTurns(): UsageTurn[] {
  return Array.from({ length: 180 }, (_, index) => {
    const profile = USAGE_PREVIEW_PROFILES[index % 4]!;
    const createdAt = new Date(USAGE_PREVIEW_NOW - (index % 30) * 86_400_000 - (index % 8) * 3_600_000).toISOString();
    const inputTokens = (index + 1) * 530;
    const outputTokens = (index + 1) * 39;
    const cacheReadTokens = (index + 1) * 250;
    const measured = index % 15 !== 0;
    return { ...emptyUsageMetrics(), id: `preview-turn-${index}`, providerId: profile.providerId,
      accountProfileId: index === 0 ? "unattributed" : profile.id,
      modelId: index % 8 < 4 ? "primary-model" : "fast-model", createdAt,
      completedAt: new Date(Date.parse(createdAt) + 60_000).toISOString(), turns: 1, measuredTurns: measured ? 1 : 0,
      inputTokens: measured ? inputTokens : 0, outputTokens: measured ? outputTokens : 0,
      cacheReadTokens: measured ? cacheReadTokens : 0, cacheCreationTokens: 0,
      tokens: measured ? inputTokens + outputTokens - (profile.providerId === "codex" ? cacheReadTokens : 0) : 0,
      costUsd: profile.providerId === "claude-code" && measured ? (index + 1) / 60 : null,
      costReportedTurns: profile.providerId === "claude-code" && measured ? 1 : 0,
      turnRequest: null };
  });
}

/** Claude names its windows (`session`, `weekly`), so the preview shows pace and elapsed time; Codex stays unknown-length. */
function quota(): QuotaObservation[] {
  const nowSeconds = Math.floor(USAGE_PREVIEW_NOW / 1000);
  return USAGE_PREVIEW_PROFILES.flatMap((profile, accountIndex) => {
    const claude = profile.providerId === "claude-code";
    const session = Array.from({ length: 12 }, (_, index) => ({
      providerId: profile.providerId, accountProfileId: profile.id, windowId: claude ? "session" : "primary", label: "5-hour limit",
      observedAt: new Date(USAGE_PREVIEW_NOW - (11 - index) * 3_600_000).toISOString(),
      usedPercent: (index * 8 + accountIndex * 12) % 100,
      resetsAt: nowSeconds + 3_600 * 2,
      source: claude ? "oauth" : "rpc",
    }));
    const weekly = claude ? Array.from({ length: 12 }, (_, index) => ({
      providerId: profile.providerId, accountProfileId: profile.id, windowId: "weekly", label: "Weekly limit",
      observedAt: new Date(USAGE_PREVIEW_NOW - (11 - index) * 3_600_000).toISOString(),
      usedPercent: 40 + accountIndex * 25 + index,
      resetsAt: nowSeconds + 86_400 * 3,
      source: "oauth",
    })) : [];
    return [...session, ...weekly];
  });
}

/** Deterministic fixture for the actual UsageView, never installed as product data. */
export function usagePreviewReport(args: UsageStatisticsArgs, empty = false): UsageStatisticsReport {
  const all = empty ? [] : usagePreviewTurns();
  const inScope = (row: { providerId: string; accountProfileId: string }) => (!args.providerId || row.providerId === args.providerId) && (!args.accountProfileId || row.accountProfileId === args.accountProfileId);
  const within = (from: string, to: string) => all.filter((row) => inScope(row) && row.createdAt >= from && row.createdAt < to
    && (args.modelId === undefined || row.modelId === args.modelId));
  const selected = within(args.from, args.to);
  const previousTotals = args.previous ? emptyUsageMetrics() : null;
  if (previousTotals && args.previous) for (const row of within(args.previous.from, args.previous.to)) addUsageMetrics(previousTotals, row);
  const totals = emptyUsageMetrics();
  const accounts = new Map<string, UsageStatisticsReport["accounts"][number]>();
  const models = new Map<string, UsageStatisticsReport["models"][number]>();
  const buckets = new Map<string, UsageStatisticsReport["series"][number]>();
  for (let at = Date.parse(args.from); at < Date.parse(args.to); at += 30 * 60_000) {
    const key = usageBucketKey(new Date(at).toISOString(), args.timeZone, args.granularity);
    buckets.set(key, { at: key, ...emptyUsageMetrics(), providers: {} });
  }
  for (const row of selected) {
    addUsageMetrics(totals, row);
    const accountKey = `${row.providerId}:${row.accountProfileId}`;
    const account = accounts.get(accountKey) ?? { providerId: row.providerId, accountProfileId: row.accountProfileId, ...emptyUsageMetrics() };
    addUsageMetrics(account, row); accounts.set(accountKey, account);
    const modelKey = `${row.providerId}:${row.modelId}`;
    const model = models.get(modelKey) ?? { providerId: row.providerId, modelId: row.modelId, ...emptyUsageMetrics() };
    addUsageMetrics(model, row); models.set(modelKey, model);
    const key = usageBucketKey(row.createdAt, args.timeZone, args.granularity);
    const bucket = buckets.get(key) ?? { at: key, ...emptyUsageMetrics(), providers: {} };
    addUsageMetrics(bucket, row); buckets.set(key, bucket);
    const share = bucket.providers[row.providerId] ?? emptyUsageMetrics();
    addUsageMetrics(share, row); bucket.providers[row.providerId] = share;
  }
  const observations = quota().filter(inScope);
  const latest = new Map<string, QuotaObservation>();
  for (const row of observations) latest.set(`${row.providerId}:${row.accountProfileId}:${row.windowId}`, row);
  return { totals, previousTotals, series: [...buckets.values()], accounts: [...accounts.values()], models: [...models.values()],
    knownAccounts: [...new Map(all.map((row) => [`${row.providerId}:${row.accountProfileId}`, { providerId: row.providerId, accountProfileId: row.accountProfileId }])).values()],
    turns: selected.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)).slice(args.offset, args.offset + args.limit),
    quota: observations.filter((row) => row.observedAt >= args.from && row.observedAt < args.to), latestQuota: [...latest.values()],
    quotaHistoryTruncated: false, generatedAt: new Date(USAGE_PREVIEW_NOW).toISOString() };
}

/** In-memory bridge for exercising the full Usage → Providers settings flow. */
export function installUsagePreviewBridge(readDelay = 0) {
  const bridge = window.api;
  if (!bridge) throw new Error("Usage fixtures require the dev bridge.");
  let report: DailyUsageReport = {
    ...dailyUsageWindow(),
    providers: DAILY_LIMIT_PROVIDERS.map((providerId, index) => ({
      providerId,
      limit: null,
      tokens: [6_610_456, 9_163_910][index] ?? 0,
      costUsd: index === 0 ? 3.25 : null,
      costReportedTurns: index === 0 ? 1 : 0,
      costAvailable: index === 0,
      turns: index < 2 ? 4 : 0,
      reached: false,
    })),
  };
  bridge.persistence = {
    ...bridge.persistence,
    usageStatistics: async (args) => ({ ok: true, report: usagePreviewReport(args) }),
    dailyUsage: {
      read: async () => {
        if (readDelay) await new Promise((resolve) => setTimeout(resolve, readDelay));
        return report;
      },
      update: async ({ providerId, limit }) => {
        report = { ...report, providers: report.providers.map((usage) =>
          usage.providerId === providerId ? { ...usage, limit, reached: dailyLimitReached({ ...usage, limit }) } : usage) };
        return report;
      },
    },
  } as NonNullable<typeof bridge.persistence>;
}
