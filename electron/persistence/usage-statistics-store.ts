import type { ProviderId, RateLimitsSnapshotResponse } from "../../src/lib/providers/provider.types";
import { selectedProviderAccount } from "../../src/lib/providers/provider-account-selection";
import {
  addUsageMetrics, emptyUsageMetrics, quotaObservations, usageBucketKey, UNATTRIBUTED_ACCOUNT_ID,
  type QuotaObservation, type UsageAccountTotal, type UsageMetrics, type UsageModelTotal,
  type UsageSeriesPoint, type UsageStatisticsArgs, type UsageStatisticsReport, type UsageTurn,
} from "../../src/lib/providers/usage-statistics";
import { readTurnRequestMeasurement } from "../../src/lib/providers/turn-request-measurement";
import { METRIC_SUMS, TURN_METRICS, TURN_REQUEST_JSON, USAGE_CTE } from "./usage-statistics-query";
import { DELEGATED_TASK_RUN_KIND } from "../../src/lib/runs/delegated-task";
import { readTaskTurnUsage } from "./task-turn-usage";
import { WorkspaceUsageStore } from "./workspace-usage-store";
import type { BridgeEvent } from "../providers/types";

interface UsageDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): {
    run(...args: any[]): unknown;
    all(...args: any[]): unknown[];
    get(...args: any[]): unknown;
  };
  transaction<T>(run: () => T): (() => T) & { immediate(): T };
}

/** Metadata only: no prompts, paths, account credentials or message bodies. */
export class UsageStatisticsStore {
  /** The same usage rows, broken down by the workspace each turn ran in. */
  readonly workspaceUsage: WorkspaceUsageStore;

  constructor(private readonly db: UsageDatabase) {
    this.workspaceUsage = new WorkspaceUsageStore(db);
    db.exec(`
      CREATE TABLE IF NOT EXISTS usage_turns (
        id TEXT PRIMARY KEY, provider_id TEXT NOT NULL, account_profile_id TEXT NOT NULL,
        model_id TEXT, model_sequence INTEGER NOT NULL DEFAULT -1, account_sequence INTEGER NOT NULL DEFAULT -1,
        created_at TEXT NOT NULL, completed_at TEXT, usage_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_usage_turns_period ON usage_turns (created_at, provider_id, account_profile_id);
      CREATE TABLE IF NOT EXISTS usage_quota_observations (
        provider_id TEXT NOT NULL, account_profile_id TEXT NOT NULL, window_id TEXT NOT NULL,
        minute TEXT NOT NULL, observed_at TEXT NOT NULL, label TEXT NOT NULL,
        used_percent REAL NOT NULL, resets_at REAL, source TEXT NOT NULL,
        PRIMARY KEY (provider_id, account_profile_id, window_id, minute)
      );
      CREATE INDEX IF NOT EXISTS idx_usage_quota_period ON usage_quota_observations (observed_at);
      CREATE TABLE IF NOT EXISTS usage_quota_snapshots (
        provider_id TEXT NOT NULL, account_profile_id TEXT NOT NULL, observed_at TEXT NOT NULL,
        PRIMARY KEY (provider_id, account_profile_id)
      );
      CREATE TABLE IF NOT EXISTS usage_statistics_meta (key TEXT PRIMARY KEY);
    `);
    // Existing turn rows have no execution-account evidence. Keep them explicitly
    // unattributed; never infer it from today's selected account. Import once,
    // atomically, across concurrent main/host connections.
    db.transaction(() => {
      if (db.prepare("SELECT key FROM usage_statistics_meta WHERE key = 'turn-history-imported'").get()) return;
      db.prepare(`INSERT OR IGNORE INTO usage_turns
      (id, provider_id, account_profile_id, model_id, created_at, completed_at, usage_json)
      SELECT id, provider_id, ?, NULL,
        created_at, completed_at, usage_json FROM turns
      WHERE provider_id IN ('claude-code', 'codex', 'cursor', 'kiro')`).run(UNATTRIBUTED_ACCOUNT_ID);
      db.prepare("INSERT INTO usage_statistics_meta (key) VALUES ('turn-history-imported')").run();
    }).immediate(); // IMMEDIATE: it reads before it writes; see SqliteStore.persistTaskTurnDelta.
  }

  beginTurn(args: { id: string; providerId: ProviderId; accountProfileId?: string; modelId?: string; createdAt: string }) {
    this.db.prepare(`INSERT INTO usage_turns
      (id, provider_id, account_profile_id, model_id, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET account_profile_id = excluded.account_profile_id, model_id = excluded.model_id`)
      .run(args.id, args.providerId, args.accountProfileId ?? UNATTRIBUTED_ACCOUNT_ID, args.modelId ?? null, args.createdAt);
  }

  resolveModel(id: string, modelId: string, sequence: number) {
    this.db.prepare("UPDATE usage_turns SET model_id = ?, model_sequence = ? WHERE id = ? AND model_sequence < ?")
      .run(modelId, sequence, id, sequence);
  }

  observeEvent(id: string, event: BridgeEvent, sequence: number) {
    if (event.type === "model_resolved") this.resolveModel(id, event.resolvedModel, sequence);
    if ((event.type === "provider_session" || event.type === "provider_turn") && event.accountProfileId) {
      this.db.prepare(`UPDATE usage_turns SET provider_id = ?, account_profile_id = ?, account_sequence = ?
        WHERE id = ? AND account_sequence < ?`).run(event.providerId, event.accountProfileId, sequence, id, sequence);
    }
  }

  completeTurn(id: string, completedAt: string, usageJson: string | null) {
    this.db.prepare(`UPDATE usage_turns SET completed_at = COALESCE(completed_at, ?),
      usage_json = COALESCE(?, usage_json) WHERE id = ?`).run(completedAt, usageJson, id);
  }

  /** Existing reads supply observations; storing them creates no provider traffic. */
  recordQuota(snapshot: RateLimitsSnapshotResponse, options?: { claudeAccountProfileId?: string; codexAccountProfileId?: string; source?: string; observedWindowIds?: string[] },
    observedAt = new Date().toISOString()) {
    const insert = this.db.prepare(`INSERT INTO usage_quota_observations
      (provider_id, account_profile_id, window_id, minute, observed_at, label, used_percent, resets_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider_id, account_profile_id, window_id, minute) DO UPDATE SET
        observed_at = excluded.observed_at, label = excluded.label, used_percent = excluded.used_percent,
        resets_at = excluded.resets_at, source = excluded.source
      WHERE excluded.observed_at > observed_at`);
    // Persist the successful snapshot boundary even when it has no windows.
    // Otherwise an absent credit window stays at its last historical value.
    const markSnapshot = this.db.prepare(`INSERT INTO usage_quota_snapshots
      (provider_id, account_profile_id, observed_at) VALUES (?, ?, ?)
      ON CONFLICT(provider_id, account_profile_id) DO UPDATE SET observed_at = excluded.observed_at
      WHERE excluded.observed_at > observed_at`);
    this.db.transaction(() => {
      for (const providerId of ["claude-code", "codex", "cursor", "kiro"] as const) {
        const provider = snapshot[providerId === "claude-code" ? "claude" : providerId];
        if (provider.source === "unavailable" || provider.error) continue;
        const accountId = selectedProviderAccount(providerId, options);
        // SDK and rolling Codex notifications are partial observations.
        if (options?.source !== "sdk" && options?.source !== "notification") markSnapshot.run(providerId, accountId, observedAt);
        for (const sample of quotaObservations(snapshot, providerId, accountId, observedAt)) {
          if (options?.observedWindowIds && !options.observedWindowIds.includes(sample.windowId)) continue;
          insert.run(providerId, sample.accountProfileId, sample.windowId, observedAt.slice(0, 16), observedAt,
            sample.label, sample.usedPercent, sample.resetsAt, options?.source ?? sample.source);
        }
      }
    })();
    // A year's minute-grained observations is bounded independently of turn history.
    const before = new Date(Date.parse(observedAt) - 366 * 86_400_000).toISOString();
    this.db.prepare("DELETE FROM usage_quota_observations WHERE observed_at < ?").run(before);
  }

  /** The completed turns of the named tasks in a period, read by task and bounded (`task-turn-usage.ts`). */
  readTaskTurns(args: Parameters<typeof readTaskTurnUsage>[1]) {
    return readTaskTurnUsage(this.db, args);
  }

  /** Indexed, direct delegation edges only. Never infer ownership from a shared workspace. */
  delegatedUsageTasks(parent: string, from: string, until: string, limit: number) {
    return this.db.prepare(`SELECT workspace_id AS workspaceId, task_id AS taskId, created_at AS started, completed_at AS ended
      FROM runs WHERE origin_kind = 'task' AND origin_id = ? AND kind = ? AND task_id IS NOT NULL
      AND created_at < ? AND (completed_at IS NULL OR completed_at >= ?)
      ORDER BY updated_at DESC LIMIT ?`).all(parent, DELEGATED_TASK_RUN_KIND, until, from, limit) as
      { workspaceId: string; taskId: string; started: string; ended: string | null }[];
  }

  read(args: UsageStatisticsArgs): UsageStatisticsReport {
    return this.db.transaction(() => this.readReport(args))();
  }

  /** Global provider totals use the exact same measured-token and reported-cost contract as AI usage. */
  readPeriodTotals(args: { from: string; to: string }): Array<UsageMetrics & { providerId: ProviderId }> {
    return this.db.prepare(`${USAGE_CTE} SELECT provider_id AS providerId, ${METRIC_SUMS}
      FROM usage GROUP BY provider_id`).all(args.from, args.to, null, null, null, null, 0, null) as Array<UsageMetrics & { providerId: ProviderId }>;
  }

  hasReportedCost(providerId: ProviderId): boolean {
    return Boolean(this.db.prepare(`${USAGE_CTE} SELECT 1 FROM usage WHERE cost IS NOT NULL LIMIT 1`)
      .get("0000", "9999", providerId, providerId, null, null, 0, null));
  }

  private readReport(args: UsageStatisticsArgs): UsageStatisticsReport {
    const params = [args.from, args.to, args.providerId ?? null, args.providerId ?? null,
      args.accountProfileId ?? null, args.accountProfileId ?? null];
    const filterParams = [args.modelId === undefined ? 0 : 1, args.modelId ?? null];
    const turnParams = [...params, ...filterParams];
    const readTotals = (from: string, to: string) => {
      const sums = this.db.prepare(`${USAGE_CTE} SELECT ${METRIC_SUMS} FROM usage`)
        .get(from, to, ...params.slice(2), ...filterParams) as UsageMetrics;
      sums.measuredTurns ??= 0;
      sums.costReportedTurns ??= 0;
      return sums;
    };
    const totals = readTotals(args.from, args.to);
    // Same filters, the earlier period's own bounds: one more aggregate, no rows.
    const previousTotals = args.previous ? readTotals(args.previous.from, args.previous.to) : null;
    const accounts = this.db.prepare(`${USAGE_CTE} SELECT provider_id AS providerId,
      account_profile_id AS accountProfileId, ${METRIC_SUMS} FROM usage GROUP BY provider_id, account_profile_id
      ORDER BY tokens DESC, provider_id, account_profile_id`).all(...turnParams) as UsageAccountTotal[];
    const models = this.db.prepare(`${USAGE_CTE} SELECT provider_id AS providerId, model_id AS modelId,
      ${METRIC_SUMS} FROM usage GROUP BY provider_id, model_id ORDER BY tokens DESC, provider_id, model_id`)
      .all(...turnParams) as UsageModelTotal[];
    // Minute groups preserve half/quarter-hour timezone boundaries. Aggregate in
    // SQLite first so all prompt-free rows need not cross into the renderer.
    const minutes = this.db.prepare(`${USAGE_CTE} SELECT strftime('%Y-%m-%dT%H:%M:00Z', created_at) AS at,
      provider_id AS providerId, ${METRIC_SUMS} FROM usage GROUP BY at, provider_id ORDER BY at, provider_id`)
      .all(...turnParams) as Array<UsageMetrics & { at: string; providerId: ProviderId }>;
    const buckets = new Map<string, UsageSeriesPoint>();
    const bucket = (key: string) => {
      let point = buckets.get(key);
      if (!point) {
        point = { at: key, ...emptyUsageMetrics(), providers: {} };
        buckets.set(key, point);
      }
      return point;
    };
    for (let at = Date.parse(args.from); at < Date.parse(args.to); at += 30 * 60_000) {
      bucket(usageBucketKey(new Date(at).toISOString(), args.timeZone, args.granularity));
    }
    bucket(usageBucketKey(new Date(Date.parse(args.to) - 1).toISOString(), args.timeZone, args.granularity));
    for (const { at, providerId, ...metrics } of minutes) {
      const point = bucket(usageBucketKey(at, args.timeZone, args.granularity));
      metrics.measuredTurns ??= 0;
      metrics.costReportedTurns ??= 0;
      addUsageMetrics(point, metrics);
      const share = point.providers[providerId] ?? emptyUsageMetrics();
      addUsageMetrics(share, metrics);
      point.providers[providerId] = share;
    }
    const turns = (this.db.prepare(`${USAGE_CTE} SELECT id, provider_id AS providerId,
      account_profile_id AS accountProfileId, model_id AS modelId, created_at AS createdAt,
      completed_at AS completedAt, ${TURN_METRICS}, ${TURN_REQUEST_JSON} AS turnRequest
      FROM usage ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...turnParams, args.limit, args.offset) as Array<Omit<UsageTurn, "turnRequest"> & { turnRequest: unknown }>)
      // Rows without a measurement (older builds, no usage reported) read as unknown.
      .map((turn) => ({ ...turn, turnRequest: readTurnRequestMeasurement(turn.turnRequest) }));
    const knownAccounts = this.db.prepare(`SELECT DISTINCT provider_id AS providerId, account_profile_id AS accountProfileId
      FROM usage_turns UNION SELECT DISTINCT provider_id, account_profile_id FROM usage_quota_observations`)
      .all() as UsageStatisticsReport["knownAccounts"];
    const quota = this.db.prepare(`SELECT provider_id AS providerId, account_profile_id AS accountProfileId,
      window_id AS windowId, observed_at AS observedAt, label, used_percent AS usedPercent, resets_at AS resetsAt, source
      FROM usage_quota_observations WHERE observed_at >= ? AND observed_at < ?
        AND (? IS NULL OR provider_id = ?) AND (? IS NULL OR account_profile_id = ?)
      ORDER BY observed_at DESC, provider_id, account_profile_id, window_id LIMIT 2001`).all(...params) as QuotaObservation[];
    const latestQuota = this.db.prepare(`SELECT provider_id AS providerId, account_profile_id AS accountProfileId,
      window_id AS windowId, observed_at AS observedAt, label, used_percent AS usedPercent, resets_at AS resetsAt, source
      FROM (SELECT q.*, ROW_NUMBER() OVER (
        PARTITION BY q.provider_id, q.account_profile_id, q.window_id ORDER BY q.observed_at DESC) AS rank
        FROM usage_quota_observations q LEFT JOIN usage_quota_snapshots s
          USING (provider_id, account_profile_id)
        WHERE (? IS NULL OR q.provider_id = ?) AND (? IS NULL OR q.account_profile_id = ?)
          AND (s.observed_at IS NULL OR q.observed_at >= s.observed_at))
      WHERE rank = 1 ORDER BY provider_id, account_profile_id, window_id`)
      .all(args.providerId ?? null, args.providerId ?? null, args.accountProfileId ?? null, args.accountProfileId ?? null) as QuotaObservation[];
    return { totals, previousTotals, series: [...buckets.values()], accounts, models, knownAccounts, latestQuota,
      turns, quota: quota.slice(0, 2000).reverse(), quotaHistoryTruncated: quota.length > 2000,
      generatedAt: new Date().toISOString() };
  }
}
