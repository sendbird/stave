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
