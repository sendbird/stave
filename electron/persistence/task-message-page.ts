import type Database from "better-sqlite3";
import type { TaskMessagePageQuery } from "../../src/lib/db/task-message-page-budget";

export interface WorkspaceMessageRow {
  id: string;
  task_id: string;
  role: "user" | "assistant";
  model: string;
  provider_id: string;
  content: string;
  is_streaming: number;
  parts_json: string;
  message_json: string | null;
}

export function readTaskMessageRows(db: Database.Database, args: TaskMessagePageQuery & {
  workspaceId: string;
  taskId: string;
  limit: number;
  offset: number;
}): WorkspaceMessageRow[] {
  const columns = "id, task_id, role, model, provider_id, content, is_streaming, parts_json, message_json";
  const page = "WHERE workspace_id = ? AND task_id = ? ORDER BY rowid DESC LIMIT ? OFFSET ?";
  const bindings = [args.workspaceId, args.taskId, args.limit, args.offset];
  if (args.maxPayloadBytes === undefined) {
    return db.prepare(`SELECT ${columns} FROM messages ${page}`).all(...bindings) as WorkspaceMessageRow[];
  }

  // Size the candidate rows inside SQLite. Return only the contiguous newest
  // rows that fit, so an oversized row cannot be transferred or silently skipped.
  return db.prepare(`
    WITH candidate AS (
      SELECT rowid,
        coalesce(octet_length(message_json), 0) + octet_length(content) + octet_length(parts_json) +
          octet_length(id) + octet_length(task_id) + octet_length(role) +
          octet_length(model) + octet_length(provider_id) AS bytes
      FROM messages ${page}
    ),
    sized AS (
      SELECT rowid, sum(bytes) OVER (ORDER BY rowid DESC) AS total_bytes FROM candidate
    )
    SELECT ${columns} FROM messages
    WHERE rowid IN (SELECT rowid FROM sized WHERE total_bytes <= ?)
    ORDER BY rowid DESC
  `).all(...bindings, args.maxPayloadBytes) as WorkspaceMessageRow[];
}
