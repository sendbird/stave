import {
  cancelRunStep,
  claimRunStep,
  queueRunStep,
  completeRunStep,
  failRunStep,
  interruptRunStep,
  markRunStepWaiting,
  resumeRunStep,
  refineRunStepTarget,
  RunReceiptRecordSchema,
  RunRecordSchema,
  RunStepRecordSchema,
  RunStepTargetSchema,
  type RunReceiptRecord,
  type RunRecord,
  type RunStepKind,
  type RunStepRecord,
  type RunStepTarget,
  type RunStepTransition,
} from "../../src/lib/runs/run-domain";

interface RunLedgerStatement {
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
  run: (...params: unknown[]) => { changes?: number | bigint };
}

interface RunLedgerDatabase {
  exec: (sql: string) => unknown;
  prepare: (sql: string) => RunLedgerStatement;
  transaction: <TResult>(callback: () => TResult) => (() => TResult) & { immediate: () => TResult };
}

interface RunRow {
  id: string;
  kind: string;
  origin_kind: string;
  origin_id: string;
  project_path: string;
  workspace_id: string;
  task_id: string | null;
  status: string;
  policy_json: string;
  provenance_json: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  error: string | null;
}

interface RunStepRow {
  id: string;
  run_id: string;
  kind: string;
  target_json: string | null;
  dependency_ids_json: string;
  status: string;
  attempt: number;
  execution_id: string | null;
  claim_idempotency_key: string | null;
  input_hash: string;
  result_artifact_ref: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
  error: string | null;
}

interface RunReceiptRow {
  run_id: string;
  step_id: string;
  sequence: number;
  receipt_type: string;
  execution_id: string | null;
  idempotency_key: string;
  created_at: string;
  detail_json: string | null;
}

const RUN_COLUMNS = `
  id,
  kind,
  origin_kind,
  origin_id,
  project_path,
  workspace_id,
  task_id,
  status,
  policy_json,
  provenance_json,
  created_at,
  updated_at,
  completed_at,
  error
`;

const RUN_STEP_COLUMNS = `
  id,
  run_id,
  kind,
  target_json,
  dependency_ids_json,
  status,
  attempt,
  execution_id,
  claim_idempotency_key,
  input_hash,
  result_artifact_ref,
  created_at,
  updated_at,
  started_at,
  completed_at,
  error
`;

type RunLedgerPersistenceRejectionReason =
  | "input-mismatch"
  | "not-found"
  | "run-conflict"
  | "step-conflict";

export type RunLedgerTransitionResult =
  | RunStepTransition
  | {
      accepted: false;
      reason: RunLedgerPersistenceRejectionReason;
      run: RunRecord | null;
      step: RunStepRecord | null;
      receipts: [];
    };

function parseJson(value: string) {
  return JSON.parse(value) as unknown;
}

function mapRunRow(row: RunRow): RunRecord {
  return RunRecordSchema.parse({
    id: row.id,
    kind: row.kind,
    origin: {
      kind: row.origin_kind,
      id: row.origin_id,
    },
    ownership: {
      repositoryPath: row.project_path,
      workspaceId: row.workspace_id,
      taskId: row.task_id,
    },
    status: row.status,
    policy: parseJson(row.policy_json),
    provenance: parseJson(row.provenance_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    error: row.error,
  });
}

function mapRunStepRow(row: RunStepRow): RunStepRecord {
  return RunStepRecordSchema.parse({
    id: row.id,
    runId: row.run_id,
    kind: row.kind,
    target: row.target_json ? parseJson(row.target_json) : null,
    dependencyIds: parseJson(row.dependency_ids_json),
    status: row.status,
    attempt: row.attempt,
    executionId: row.execution_id,
    claimIdempotencyKey: row.claim_idempotency_key,
    inputHash: row.input_hash,
    resultArtifactRef: row.result_artifact_ref,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    error: row.error,
  });
}

function mapRunReceiptRow(row: RunReceiptRow): RunReceiptRecord {
  return RunReceiptRecordSchema.parse({
    runId: row.run_id,
    stepId: row.step_id,
    sequence: row.sequence,
    type: row.receipt_type,
    executionId: row.execution_id,
    idempotencyKey: row.idempotency_key,
    timestamp: row.created_at,
    detail: row.detail_json ? parseJson(row.detail_json) : null,
  });
}

function sameJson(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function hasRunIdentityConflict(existing: RunRecord, incoming: RunRecord) {
  return (
    existing.kind !== incoming.kind ||
    !sameJson(existing.origin, incoming.origin) ||
    !sameJson(existing.ownership, incoming.ownership) ||
    !sameJson(existing.policy, incoming.policy) ||
    !sameJson(existing.provenance, incoming.provenance)
  );
}

function hasStepIdentityConflict(
  existing: RunStepRecord,
  incoming: RunStepRecord,
) {
  return (
    existing.runId !== incoming.runId ||
    existing.kind !== incoming.kind ||
    hasStepTargetConflict(existing.target, incoming.target) ||
    !sameJson(existing.dependencyIds, incoming.dependencyIds)
  );
}

/**
 * A step's delegation target is its anchor to a real task. Re-claiming a step
 * that already points at a different task is the failure mode that would create
 * a second child behind the same idempotency key, so it is a conflict rather
 * than an overwrite. Filling in a target that was not there yet is allowed.
 */
function hasStepTargetConflict(
  existing: RunStepTarget | null,
  incoming: RunStepTarget | null,
) {
  if (!existing || !incoming) {
    return false;
  }
  return (
    existing.taskId !== incoming.taskId ||
    existing.workspaceId !== incoming.workspaceId
  );
}

export class RunLedgerStore {
  private readonly db: RunLedgerDatabase;

  constructor(database: unknown) {
    this.db = database as RunLedgerDatabase;
    this.bootstrap();
  }

  private bootstrap() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        origin_kind TEXT NOT NULL,
        origin_id TEXT NOT NULL,
        project_path TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        task_id TEXT,
        status TEXT NOT NULL,
        policy_json TEXT NOT NULL,
        provenance_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        error TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_runs_ownership_updated
        ON runs (project_path, workspace_id, task_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS run_steps (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        target_json TEXT,
        dependency_ids_json TEXT NOT NULL,
        status TEXT NOT NULL,
        attempt INTEGER NOT NULL DEFAULT 0,
        execution_id TEXT,
        claim_idempotency_key TEXT,
        input_hash TEXT NOT NULL,
        result_artifact_ref TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        error TEXT,
        FOREIGN KEY (run_id) REFERENCES runs(id)
      );

      CREATE INDEX IF NOT EXISTS idx_run_steps_run_status
        ON run_steps (run_id, status, updated_at DESC);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_run_steps_run_id
        ON run_steps (run_id, id);

      CREATE TABLE IF NOT EXISTS run_receipts (
        run_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        receipt_type TEXT NOT NULL,
        execution_id TEXT,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        detail_json TEXT,
        PRIMARY KEY (run_id, sequence),
        FOREIGN KEY (run_id) REFERENCES runs(id),
        FOREIGN KEY (step_id) REFERENCES run_steps(id)
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_run_receipts_idempotency
        ON run_receipts (run_id, idempotency_key);

      CREATE INDEX IF NOT EXISTS idx_run_receipts_step_sequence
        ON run_receipts (step_id, sequence);

      CREATE INDEX IF NOT EXISTS idx_runs_origin_updated
        ON runs (origin_kind, origin_id, updated_at DESC);

      CREATE INDEX IF NOT EXISTS idx_run_steps_kind_status
        ON run_steps (kind, status, updated_at DESC);
    `);
    this.migrate();
  }

  /**
   * Schema version 2 adds `run_steps.target_json`. `CREATE TABLE IF NOT EXISTS`
   * leaves an already-created table alone, so a database written by version 1
   * needs the column added explicitly. Existing rows keep a null target, which
   * is exactly what a `secondary-provider-turn` step means, so no Compare Judge
   * row is rewritten.
   */
  private migrate() {
    const columns = this.db
      .prepare(`PRAGMA table_info(run_steps)`)
      .all() as Array<{ name: string }>;
    if (columns.some((column) => column.name === "target_json")) {
      return;
    }
    this.db.exec(`ALTER TABLE run_steps ADD COLUMN target_json TEXT`);
  }

  private getRun(runId: string): RunRecord | null {
    const row = this.db
      .prepare(`SELECT ${RUN_COLUMNS} FROM runs WHERE id = ?`)
      .get(runId) as RunRow | undefined;
    return row ? mapRunRow(row) : null;
  }

  private getStep(stepId: string): RunStepRecord | null {
    const row = this.db
      .prepare(`SELECT ${RUN_STEP_COLUMNS} FROM run_steps WHERE id = ?`)
      .get(stepId) as RunStepRow | undefined;
    return row ? mapRunStepRow(row) : null;
  }

  getAggregate(args: { runId: string; stepId: string }) {
    const run = this.getRun(args.runId);
    const step = this.getStep(args.stepId);
    return run && step && step.runId === run.id ? { run, step } : null;
  }

  private insertRun(run: RunRecord) {
    this.db
      .prepare(
        `
        INSERT INTO runs (${RUN_COLUMNS})
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        run.id,
        run.kind,
        run.origin.kind,
        run.origin.id,
        run.ownership.repositoryPath,
        run.ownership.workspaceId,
        run.ownership.taskId,
        run.status,
        JSON.stringify(run.policy),
        JSON.stringify(run.provenance),
        run.createdAt,
        run.updatedAt,
        run.completedAt,
        run.error,
      );
  }

  private insertStep(step: RunStepRecord) {
    this.db
      .prepare(
        `
        INSERT INTO run_steps (${RUN_STEP_COLUMNS})
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        step.id,
        step.runId,
        step.kind,
        step.target ? JSON.stringify(step.target) : null,
        JSON.stringify(step.dependencyIds),
        step.status,
        step.attempt,
        step.executionId,
        step.claimIdempotencyKey,
        step.inputHash,
        step.resultArtifactRef,
        step.createdAt,
        step.updatedAt,
        step.startedAt,
        step.completedAt,
        step.error,
      );
  }

  private persistTransition(transition: RunStepTransition) {
    if (!transition.accepted || transition.duplicate) {
      return;
    }
    this.db
      .prepare(
        `
        UPDATE runs
        SET
          status = ?,
          updated_at = ?,
          completed_at = ?,
          error = ?
        WHERE id = ?
      `,
      )
      .run(
        transition.run.status,
        transition.run.updatedAt,
        transition.run.completedAt,
        transition.run.error,
        transition.run.id,
      );
    this.db
      .prepare(
        `
        UPDATE run_steps
        SET
          status = ?,
          attempt = ?,
          execution_id = ?,
          claim_idempotency_key = ?,
          input_hash = ?,
          result_artifact_ref = ?,
          updated_at = ?,
          started_at = ?,
          completed_at = ?,
          error = ?
        WHERE id = ?
      `,
      )
      .run(
        transition.step.status,
        transition.step.attempt,
        transition.step.executionId,
        transition.step.claimIdempotencyKey,
        transition.step.inputHash,
        transition.step.resultArtifactRef,
        transition.step.updatedAt,
        transition.step.startedAt,
        transition.step.completedAt,
        transition.step.error,
        transition.step.id,
      );

    const sequenceRow = this.db
      .prepare(
        `
        SELECT COALESCE(MAX(sequence), 0) AS sequence
        FROM run_receipts
        WHERE run_id = ?
      `,
      )
      .get(transition.run.id) as { sequence: number } | undefined;
    let sequence = Number(sequenceRow?.sequence ?? 0);
    for (const receipt of transition.receipts) {
      sequence += 1;
      const record = RunReceiptRecordSchema.parse({ ...receipt, sequence });
      // OR IGNORE: the idempotency unique index turns a replayed receipt into
      // a no-op instead of failing the whole transition transaction.
      this.db
        .prepare(
          `
          INSERT OR IGNORE INTO run_receipts (
            run_id,
            step_id,
            sequence,
            receipt_type,
            execution_id,
            idempotency_key,
            created_at,
            detail_json
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `,
        )
        .run(
          record.runId,
          record.stepId,
          record.sequence,
          record.type,
          record.executionId,
          record.idempotencyKey,
          record.timestamp,
          record.detail ? JSON.stringify(record.detail) : null,
        );
    }
  }

  claimStep(args: {
    run: RunRecord;
    step: RunStepRecord;
    executionId: string;
    idempotencyKey: string;
    detail?: unknown;
    now: string;
  }): RunLedgerTransitionResult {
    const incomingRun = RunRecordSchema.parse(args.run);
    const incomingStep = RunStepRecordSchema.parse(args.step);
    const tx = this.db.transaction<RunLedgerTransitionResult>(() => {
      let run = this.getRun(incomingRun.id);
      let step = this.getStep(incomingStep.id);
      if (run && hasRunIdentityConflict(run, incomingRun)) {
        return {
          accepted: false,
          reason: "run-conflict",
          run,
          step,
          receipts: [],
        };
      }
      if (step && hasStepIdentityConflict(step, incomingStep)) {
        return {
          accepted: false,
          reason: "step-conflict",
          run,
          step,
          receipts: [],
        };
      }
      if (step && step.inputHash !== incomingStep.inputHash) {
        // A fresh attempt on a step that already ended without succeeding may
        // carry revised inputs — a retry is allowed to change the
        // instructions without becoming a different delegation. It is
        // recognizable as a fresh attempt because it claims under a new
        // idempotency key; a repeat of the *initial* claim reuses the stored
        // key, so a duplicate delegate with different inputs is still refused
        // rather than silently rewriting what the key names. The stored hash
        // moves to the new attempt's inputs when the claim is accepted.
        const isRetryAttempt =
          (step.status === "failed" || step.status === "interrupted") &&
          step.claimIdempotencyKey !== null &&
          step.claimIdempotencyKey !== args.idempotencyKey;
        if (!isRetryAttempt) {
          return {
            accepted: false,
            reason: "input-mismatch",
            run,
            step,
            receipts: [],
          };
        }
        step = RunStepRecordSchema.parse({
          ...step,
          inputHash: incomingStep.inputHash,
        });
      }
      const insertRun = !run;
      const insertStep = !step;
      run ??= incomingRun;
      if (!step) {
        if (incomingStep.runId !== run.id) {
          return {
            accepted: false,
            reason: "step-conflict",
            run,
            step: null,
            receipts: [],
          };
        }
        step = incomingStep;
      }
      const transition = claimRunStep({
        run,
        step,
        executionId: args.executionId,
        idempotencyKey: args.idempotencyKey,
        detail: args.detail,
        now: args.now,
      });
      if (transition.accepted && !transition.duplicate) {
        transition.step = RunStepRecordSchema.parse({ ...transition.step, target: incomingStep.target });
      }
      if (insertRun) this.insertRun(incomingRun);
      if (insertStep) this.insertStep(incomingStep);
      if (transition.accepted && !transition.duplicate)
        this.db.prepare(`UPDATE run_steps SET target_json = ? WHERE id = ?`)
          .run(JSON.stringify(transition.step.target), transition.step.id);
      this.persistTransition(transition);
      return transition;
    });
    // IMMEDIATE: it reads before it writes; see SqliteStore.persistTaskTurnDelta.
    return tx.immediate();
  }

  /**
   * Hold a new step in the queue, or record a new reason on one already held.
   * A matching claim may return to the queue before a turn starts.
   */
  queueStep(args: { run: RunRecord; step: RunStepRecord; idempotencyKey: string; expectedUnstartedExecutionId?: string; expectedRetryExecutionId?: string; detail?: unknown; now: string }): RunLedgerTransitionResult {
    const incomingRun = RunRecordSchema.parse(args.run);
    const incomingStep = RunStepRecordSchema.parse(args.step);
    const tx = this.db.transaction<RunLedgerTransitionResult>(() => {
      const run = this.getRun(incomingRun.id);
      const step = this.getStep(incomingStep.id);
      if ((run && hasRunIdentityConflict(run, incomingRun)) || (step && hasStepIdentityConflict(step, incomingStep)) || Boolean(run) !== Boolean(step))
        return { accepted: false, reason: run && !step ? "step-conflict" : "run-conflict", run, step, receipts: [] };
      const transition = queueRunStep({ ...args, run: run ?? incomingRun,
        step: step && args.expectedRetryExecutionId
          ? { ...step, target: incomingStep.target, inputHash: incomingStep.inputHash } : step ?? incomingStep });
      if (transition.accepted && !run) {
        this.insertRun(incomingRun);
        this.insertStep(incomingStep);
      }
      this.persistTransition(transition);
      return transition;
    });
    return tx.immediate();
  }

  private transitionExisting(
    args: {
      runId: string;
      stepId: string;
    },
    apply: (aggregate: {
      run: RunRecord;
      step: RunStepRecord;
    }) => RunStepTransition,
  ): RunLedgerTransitionResult {
    const tx = this.db.transaction<RunLedgerTransitionResult>(() => {
      const aggregate = this.getAggregate(args);
      if (!aggregate) {
        return {
          accepted: false,
          reason: "not-found",
          run: this.getRun(args.runId),
          step: this.getStep(args.stepId),
          receipts: [],
        };
      }
      const transition = apply(aggregate);
      this.persistTransition(transition);
      return transition;
    });
    // IMMEDIATE: it reads before it writes; see SqliteStore.persistTaskTurnDelta.
    return tx.immediate();
  }

  markStepWaiting(args: {
    runId: string;
    stepId: string;
    executionId: string;
    idempotencyKey: string;
    detail?: unknown;
    reenter?: boolean;
    now: string;
  }) {
    return this.transitionExisting(args, ({ run, step }) =>
      markRunStepWaiting({
        run,
        step,
        executionId: args.executionId,
        idempotencyKey: args.idempotencyKey,
        detail: args.detail,
        reenter: args.reenter,
        now: args.now,
      }),
    );
  }

  resumeStep(args: { runId: string; stepId: string; executionId: string; idempotencyKey: string; now: string; detail?: unknown; reenter?: boolean }) {
    return this.transitionExisting(args, ({ run, step }) => resumeRunStep({ ...args, run, step }));
  }

  completeStep(args: {
    runId: string;
    stepId: string;
    executionId: string;
    idempotencyKey: string;
    resultArtifactRef: string;
    detail?: unknown;
    now: string;
  }) {
    return this.transitionExisting(args, ({ run, step }) =>
      completeRunStep({
        run,
        step,
        executionId: args.executionId,
        idempotencyKey: args.idempotencyKey,
        resultArtifactRef: args.resultArtifactRef,
        detail: args.detail,
        now: args.now,
      }),
    );
  }

  failStep(args: {
    runId: string;
    stepId: string;
    executionId: string;
    idempotencyKey: string;
    error: string;
    detail?: unknown;
    now: string;
  }) {
    return this.transitionExisting(args, ({ run, step }) =>
      failRunStep({
        run,
        step,
        executionId: args.executionId,
        idempotencyKey: args.idempotencyKey,
        error: args.error,
        detail: args.detail,
        now: args.now,
      }),
    );
  }

  cancelStep(args: {
    runId: string;
    stepId: string;
    idempotencyKey: string;
    expectedExecutionId?: string;
    detail?: unknown;
    error?: string;
    now: string;
  }) {
    return this.transitionExisting(args, ({ run, step }) =>
      cancelRunStep({
        run,
        step,
        idempotencyKey: args.idempotencyKey,
        expectedExecutionId: args.expectedExecutionId,
        detail: args.detail,
        error: args.error,
        now: args.now,
      }),
    );
  }

  listReceipts(args: { runId: string }): RunReceiptRecord[] {
    const rows = this.db
      .prepare(
        `
        SELECT
          run_id,
          step_id,
          sequence,
          receipt_type,
          execution_id,
          idempotency_key,
          created_at,
          detail_json
        FROM run_receipts
        WHERE run_id = ?
        ORDER BY sequence ASC
      `,
      )
      .all(args.runId) as RunReceiptRow[];
    return rows.map(mapRunReceiptRow);
  }

  /**
   * Aggregates for one origin, newest first. Delegated-task listings read the
   * ledger by parent task rather than by ownership, because a child may live in
   * a different workspace than the parent that delegated it.
   */
  listAggregatesByOrigin(args: {
    originKind: string;
    originId: string;
    limit: number;
  }) {
    const rows = this.db
      .prepare(
        `
        SELECT step.*
        FROM run_steps AS step
        JOIN runs AS run ON run.id = step.run_id
        WHERE run.origin_kind = ? AND run.origin_id = ?
        ORDER BY step.updated_at DESC, step.id ASC
        LIMIT ?
      `,
      )
      .all(args.originKind, args.originId, args.limit) as RunStepRow[];
    return rows.flatMap((row) => {
      const step = mapRunStepRow(row);
      const run = this.getRun(step.runId);
      return run ? [{ run, step }] : [];
    });
  }

  /**
   * The delegations that own one task. A delegated task is an ordinary task in its
   * own workspace, so this is how a surface showing that task finds out it was
   * delegated and by whom.
   */
  listAggregatesByOwnedTask(args: { taskId: string; limit: number }) {
    const rows = this.db
      .prepare(
        `
        SELECT step.*
        FROM run_steps AS step
        JOIN runs AS run ON run.id = step.run_id
        WHERE run.task_id = ?
        ORDER BY step.updated_at DESC, step.id ASC
        LIMIT ?
      `,
      )
      .all(args.taskId, args.limit) as RunStepRow[];
    return rows.flatMap((row) => {
      const step = mapRunStepRow(row);
      const run = this.getRun(step.runId);
      return run ? [{ run, step }] : [];
    });
  }

  /** Active aggregates of one step kind, used to reconcile against reality. */
  listActiveAggregatesByStepKind(args: { kind: RunStepKind }) {
    const rows = this.db
      .prepare(
        `
        SELECT ${RUN_STEP_COLUMNS}
        FROM run_steps
        WHERE kind = ? AND status IN ('pending', 'running', 'waiting')
        ORDER BY run_id, id
      `,
      )
      .all(args.kind) as RunStepRow[];
    return rows.flatMap((row) => {
      const step = mapRunStepRow(row);
      const run = this.getRun(step.runId);
      return run ? [{ run, step }] : [];
    });
  }

  /**
   * Elaborate a step's delegation target once the delegated work reports its
   * own identity. Repointing at a different task is refused, so a stale
   * callback can never rewrite which child a delegation owns.
   */
  setStepTarget(args: {
    runId: string;
    stepId: string;
    target: RunStepTarget;
    expectedExecutionId?: string;
    expectedTurnExecutionId?: string;
  }): boolean {
    const target = RunStepTargetSchema.parse(args.target);
    const tx = this.db.transaction(() => {
      const aggregate = this.getAggregate({
        runId: args.runId,
        stepId: args.stepId,
      });
      if (!aggregate ||
        (args.expectedExecutionId !== undefined && aggregate.step.executionId !== args.expectedExecutionId) ||
        (args.expectedTurnExecutionId !== undefined && aggregate.step.target?.turnExecutionId !== args.expectedTurnExecutionId)) {
        return false;
      }
      const refined = refineRunStepTarget({ step: aggregate.step, target });
      if (!refined.changed) {
        return false;
      }
      this.db
        .prepare(`UPDATE run_steps SET target_json = ? WHERE id = ?`)
        .run(JSON.stringify(refined.step.target), refined.step.id);
      return true;
    });
    // IMMEDIATE: it reads before it writes; see SqliteStore.persistTaskTurnDelta.
    return tx.immediate();
  }

  interruptStep(args: {
    runId: string;
    stepId: string;
    idempotencyKey: string;
    error: string;
    now: string;
  }) {
    return this.transitionExisting(args, ({ run, step }) =>
      interruptRunStep({
        run,
        step,
        idempotencyKey: args.idempotencyKey,
        error: args.error,
        now: args.now,
      }),
    );
  }

  /**
   * Restart recovery for step kinds whose execution cannot outlive the app. A
   * `delegated-task-turn` is deliberately excluded: a child is a real task that may
   * still be running after a restart, so it is reconciled against the live task
   * by `delegated-task-coordinator`, not blanket-interrupted here.
   */
  reconcileInterruptedRuns(args: { now: string }) {
    const tx = this.db.transaction(() => {
      const rows = this.db
        .prepare(
          `
          SELECT id, run_id
          FROM run_steps
          WHERE status IN ('running', 'waiting') AND kind != 'delegated-task-turn'
          ORDER BY run_id, id
        `,
        )
        .all() as Array<{ id: string; run_id: string }>;
      let reconciled = 0;
      for (const row of rows) {
        const aggregate = this.getAggregate({
          runId: row.run_id,
          stepId: row.id,
        });
        if (!aggregate) {
          continue;
        }
        const transition = interruptRunStep({
          run: aggregate.run,
          step: aggregate.step,
          idempotencyKey: `restart:${aggregate.step.executionId ?? aggregate.step.id}`,
          error: "Stave restarted before the secondary provider step finished.",
          now: args.now,
        });
        if (!transition.accepted || transition.duplicate) {
          continue;
        }
        this.persistTransition(transition);
        reconciled += 1;
      }
      return reconciled;
    });
    // IMMEDIATE: it reads before it writes; see SqliteStore.persistTaskTurnDelta.
    return tx.immediate();
  }
}
