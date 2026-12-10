import type Database from "better-sqlite3";
import type { ReplayTextMessage, TaskMessagePageQuery } from "../../src/lib/db/task-message-page";

type ReplayTextRow = Omit<ReplayTextMessage<string>, "providerId"> & { provider_id: string };

export interface WorkspaceMessageRow extends ReplayTextRow {
  task_id: string;
  is_streaming: number;
  parts_json: string;
  message_json: string | null;
}

type PageQuery = TaskMessagePageQuery & { limit: number; offset: number };

const MESSAGE_PAGE_SQL = "FROM messages WHERE workspace_id = ? AND task_id = ? ORDER BY rowid DESC LIMIT ? OFFSET ?";

export function readTaskMessageRows(db: Database.Database, args: PageQuery): WorkspaceMessageRow[] {
  return db.prepare(`
    SELECT id, task_id, role, model, provider_id, content, is_streaming, parts_json, message_json
    ${MESSAGE_PAGE_SQL}
  `).all(args.workspaceId, args.taskId, args.limit, args.offset) as WorkspaceMessageRow[];
}

export function readTaskReplayTextRows(db: Database.Database, args: PageQuery): ReplayTextMessage<string>[] {
  // The SQL function applies the same UTF-16 budget and excerpt as snapshot reads.
  const rows = db.prepare(`
    SELECT id, role, model, provider_id, stave_bound_replay_text(content) AS content
    ${MESSAGE_PAGE_SQL}
  `).all(args.workspaceId, args.taskId, args.limit, args.offset) as ReplayTextRow[];
  const prefix = `${args.workspaceId}:${args.taskId}:`;
  return rows.map(({ id, role, model, provider_id, content }) => ({
    id: id.startsWith(prefix) ? id.slice(prefix.length) : id,
    role, model, providerId: provider_id, content,
  }));
}

/**
 * The latest `limit` messages of each task, oldest first, from one read of the
 * workspace payload. `loadTaskMessagesPage` parses that payload on every call,
 * so a listing that reads many tasks (`stave_list_tasks`) uses this instead.
 * A legacy snapshot holds its messages inline; otherwise each task is one
 * bounded query on the messages table. Tasks with no messages map to [], and a
 * task whose rows cannot be read maps to null without failing the others.
 */
export function readTaskMessageTails<T>(
  db: Database.Database,
  args: { workspaceId: string; taskIds: readonly string[]; limit: number },
  payload: object,
  mapRow: (taskId: string, row: WorkspaceMessageRow) => T,
): Record<string, unknown[] | null> {
  const limit = Math.max(1, Math.min(500, Math.trunc(args.limit)));
  const inline = "messagesByTask" in payload ? (payload as { messagesByTask: Record<string, unknown[] | undefined> }).messagesByTask : null;
  const tail = (taskId: string): unknown[] | null => {
    if (inline) return (inline[taskId] ?? []).slice(-limit);
    try {
      return readTaskMessageRows(db, { workspaceId: args.workspaceId, taskId, limit, offset: 0 }).reverse().map((row) => mapRow(taskId, row));
    } catch {
      return null;
    }
  };
  return Object.fromEntries(args.taskIds.map((taskId) => [taskId, tail(taskId)]));
}
