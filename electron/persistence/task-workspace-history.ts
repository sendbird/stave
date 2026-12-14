import { z } from "zod";

const Creation = z.object({
  workspaceId: z.string(), repositoryPath: z.string(), workspacePath: z.string(), branch: z.string(),
});
type CreationResult = z.infer<typeof Creation>;

/** Accept the Local MCP result and the two provider envelopes. No workspace
 * identity comes from the prompt, input arguments, or a branch-name guess. */
function result(value: unknown, depth = 0): CreationResult | null {
  if (depth > 5 || !value) return null;
  if (typeof value === "string") {
    try { return result(JSON.parse(value), depth + 1); } catch { return null; }
  }
  if (typeof value !== "object") return null;
  const entry = value as Record<string, unknown>;
  const parsed = Creation.safeParse(entry.workspace);
  if (parsed.success) return parsed.data;
  for (const envelope of Array.isArray(value) ? value : [entry.structuredContent, entry.content, entry.text, entry.result]) {
    const found = result(envelope, depth + 1);
    if (found) return found;
  }
  return null;
}

interface Database {
  prepare(sql: string): { all(...params: unknown[]): unknown[] };
}

/** Cache only identities from old tool results. They are hints for manual
 * review, never authority to archive or to nest an existing checkout. */
export class TaskWorkspaceHistory {
  private readonly cache = new Map<string, CreationResult[]>();

  constructor(private readonly db: Database) {}

  read(workspaceId: string, taskId: string): CreationResult[] {
    const key = JSON.stringify([workspaceId, taskId]);
    const cached = this.cache.get(key);
    if (cached) return cached;
    const rows = this.db.prepare(`SELECT message_json FROM messages WHERE workspace_id = ? AND task_id = ?
      AND role = 'assistant' AND instr(message_json, 'stave_create_workspace') > 0`)
      .all(workspaceId, taskId) as { message_json: string }[];
    const hints: CreationResult[] = [];
    for (const row of rows) {
      try {
        for (const part of JSON.parse(row.message_json).parts) {
          if (part?.type !== "tool_use" || part.state !== "output-available" ||
              !/(?:^|__|:)stave_create_workspace$/.test(part.toolName)) continue;
          const found = result(part.output);
          if (found) hints.push(found);
        }
      } catch { /* Incomplete history is not evidence of ownership. */ }
    }
    if (this.cache.size >= 256) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, hints);
    return hints;
  }
}
