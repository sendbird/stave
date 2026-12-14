import type Database from "better-sqlite3";
import { matchesExpectedTail, type TruncationBoundary } from "../../src/lib/task-context/conversation-truncation";

/** Check the suffix and delete it under one writer lock, including on retry. */
export function truncateTranscript(db: Database.Database, args: TruncationBoundary) {
  const { workspaceId, taskId, messageId, expectedTail } = args;
  const prefix = `${workspaceId}:${taskId}:`;
  const predicate = `workspace_id = ? AND task_id = ? AND rowid ${args.before ? ">=" : ">"} ?`;
  return db.transaction(() => {
    const target = db.prepare(
      "SELECT rowid FROM messages WHERE id = ? AND workspace_id = ? AND task_id = ?",
    ).get(prefix + messageId, workspaceId, taskId) as { rowid: number } | undefined;
    if (!target) return { ok: false, removedCount: 0 };

    if (expectedTail) {
      const rows = db.prepare(
        `SELECT id FROM messages WHERE ${predicate} ORDER BY rowid`,
      ).all(workspaceId, taskId, target.rowid) as { id: string }[];
      if (!matchesExpectedTail(rows.map((row) => row.id), expectedTail.map((id) => prefix + id))) {
        return { ok: false, removedCount: 0 };
      }
    }
    const result = db.prepare(`DELETE FROM messages WHERE ${predicate}`).run(workspaceId, taskId, target.rowid);
    return { ok: true, removedCount: result.changes };
  }).immediate();
}
