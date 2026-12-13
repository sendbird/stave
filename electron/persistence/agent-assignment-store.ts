/**
 * Durable storage for agent assignments: which request was handed to which
 * agent version, and the workspace and task intake made for it.
 *
 * Used by: the assign runtime (host service), through `sqlite-store.ts`.
 *
 * `request_id` is unique, so a repeated click or a retried IPC call finds the
 * row it already created instead of starting the work twice. The row is
 * written before any side effect and updated as each intake step finishes.
 */
import type { AgentAssignment, AssignmentState } from "../../src/lib/agents/assign";

interface AssignmentStatement {
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
  run: (...params: unknown[]) => { changes?: number | bigint };
}

interface AssignmentDatabase {
  exec: (sql: string) => unknown;
  prepare: (sql: string) => AssignmentStatement;
}

interface Row {
  body_json: string;
}

function parse(row: unknown, mandatory = false): AgentAssignment | null {
  if (!row) return null;
  try {
    const parsed = JSON.parse((row as Row).body_json) as AgentAssignment;
    if (mandatory && (!parsed || typeof parsed !== "object" ||
        !parsed.id || !parsed.agentContentHash || !parsed.agentConfigId || !parsed.agentName || !parsed.agent)) {
      throw new Error("Invalid Agent assignment");
    }
    return parsed;
  } catch (error) {
    if (mandatory) throw new Error("The task's saved Agent assignment could not be read.");
    console.warn("[agents] skipped an unreadable assignment row", error);
    return null;
  }
}


const HEX = "[0-9a-fA-F]";
/**
 * The strict request id Tars records a responsibility's assignment under,
 * `tars-<responsibility uuid>` (`electron/host-service/tars-host.ts`), the
 * same shape as its run marker (`isTarsWorkflowId`).
 */
const TARS_REQUEST_ID_GLOB = `tars-${HEX.repeat(8)}-${HEX.repeat(4)}-${HEX.repeat(4)}-${HEX.repeat(4)}-${HEX.repeat(12)}`;

export class AgentAssignmentStore {
  private readonly db: AssignmentDatabase;

  constructor(database: unknown) {
    this.db = database as AssignmentDatabase;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_assignments (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL UNIQUE,
        agent_config_id TEXT NOT NULL,
        state TEXT NOT NULL,
        task_id TEXT,
        body_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_assignments_agent
        ON agent_assignments (agent_config_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_agent_assignments_task
        ON agent_assignments (task_id);
    `);
  }

  /** Inserts a new assignment; returns false when its request id is already recorded. */
  create(assignment: AgentAssignment): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO agent_assignments
           (id, request_id, agent_config_id, state, task_id, body_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        assignment.id,
        assignment.requestId,
        assignment.agentConfigId,
        assignment.state,
        assignment.taskId,
        JSON.stringify(assignment),
        assignment.createdAt,
        assignment.updatedAt,
      );
    return Number(result.changes ?? 0) > 0;
  }

  update(assignment: AgentAssignment) {
    this.db
      .prepare(`UPDATE agent_assignments SET state = ?, task_id = ?, body_json = ?, updated_at = ? WHERE id = ?`)
      .run(assignment.state, assignment.taskId, JSON.stringify(assignment), assignment.updatedAt, assignment.id);
  }

  get(id: string): AgentAssignment | null {
    return parse(this.db.prepare(`SELECT body_json FROM agent_assignments WHERE id = ?`).get(id));
  }

  getByRequestId(requestId: string): AgentAssignment | null {
    return parse(this.db.prepare(`SELECT body_json FROM agent_assignments WHERE request_id = ?`).get(requestId));
  }

  /** The newest assignment of a task: the agent it runs as now, unless that row has ended. */
  getByTaskId(taskId: string): AgentAssignment | null {
    return parse(
      this.db.prepare(`SELECT body_json FROM agent_assignments WHERE task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(taskId),
      true,
    );
  }

  /** `excludeTars` leaves out the assignments Tars recorded for its responsibilities. */
  list(args: { agentConfigId?: string; limit?: number; excludeTars?: boolean } = {}): AgentAssignment[] {
    const limit = Math.max(1, Math.min(args.limit ?? 100, 500));
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (args.agentConfigId) { conditions.push("agent_config_id = ?"); params.push(args.agentConfigId); }
    // Filtered before LIMIT, so a busy Tars never pushes the user's own work out of the window.
    if (args.excludeTars) { conditions.push("request_id NOT GLOB ?"); params.push(TARS_REQUEST_ID_GLOB); }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")} ` : "";
    // Replacing an agent does not write a release to the old row. Find its
    // successor across the full history, including filtered-out assignments.
    // Use the same tie-break as getByTaskId, even for same-millisecond handoffs.
    const rows = this.db.prepare(`
      SELECT a.body_json, (
        SELECT b.created_at FROM agent_assignments b
        WHERE b.task_id = a.task_id AND b.state = 'started'
          AND (b.created_at, b.rowid) > (a.created_at, a.rowid)
          AND CASE WHEN json_valid(a.body_json) AND json_valid(b.body_json) THEN
            json_extract(b.body_json, '$.workspaceId') = json_extract(a.body_json, '$.workspaceId')
            AND json_extract(b.body_json, '$.repositoryPath') = json_extract(a.body_json, '$.repositoryPath')
          END
        ORDER BY b.created_at, b.rowid LIMIT 1
      ) AS replaced_at
      FROM agent_assignments a ${where}ORDER BY a.created_at DESC, a.rowid DESC LIMIT ?
    `).all(...params, limit);
    return rows.flatMap((row) => {
      const parsed = parse(row);
      if (!parsed) return [];
      const replacement = (row as { replaced_at: string | null }).replaced_at;
      return [parsed.state === "started" && !parsed.endedAt && replacement
        ? { ...parsed, endedAt: replacement }
        : parsed];
    });
  }

  listInState(state: AssignmentState): AgentAssignment[] {
    return this.db
      .prepare(`SELECT body_json FROM agent_assignments WHERE state = ? ORDER BY created_at`)
      .all(state)
      .flatMap((row) => {
        const parsed = parse(row);
        return parsed ? [parsed] : [];
      });
  }
}
