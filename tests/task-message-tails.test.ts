import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readTaskMessageTails, type WorkspaceMessageRow } from "../electron/persistence/task-message-page";

function messagesDb() {
  const db = new Database(":memory:");
  db.run(`CREATE TABLE messages (id TEXT, workspace_id TEXT, task_id TEXT, role TEXT, model TEXT, provider_id TEXT,
    content TEXT, is_streaming INTEGER, parts_json TEXT, message_json TEXT)`);
  const insert = db.prepare("INSERT INTO messages VALUES (?, ?, ?, 'assistant', 'm', 'codex', ?, 0, '[]', NULL)");
  for (let index = 1; index <= 5; index += 1) insert.run(`w1:a:m${index}`, "w1", "a", `a${index}`);
  insert.run("w1:b:m1", "w1", "b", "b1");
  insert.run("w2:a:other", "w2", "a", "other workspace");
  return db;
}

const mapRow = (taskId: string, row: WorkspaceMessageRow) => ({ taskId, content: row.content });

describe("readTaskMessageTails", () => {
  test("reads each task's latest messages oldest first, bounded by the limit and scoped to the workspace", () => {
    const db = messagesDb();
    const tails = readTaskMessageTails(db as never, { workspaceId: "w1", taskIds: ["a", "b", "none"], limit: 3 }, { tasks: [] }, mapRow);
    expect(tails).toEqual({
      a: [{ taskId: "a", content: "a3" }, { taskId: "a", content: "a4" }, { taskId: "a", content: "a5" }],
      b: [{ taskId: "b", content: "b1" }],
      none: [],
    });
  });

  test("a legacy snapshot's inline messages are sliced without a query", () => {
    const payload = { messagesByTask: { a: [1, 2, 3, 4], b: [] } };
    expect(readTaskMessageTails(null as never, { workspaceId: "w1", taskIds: ["a", "b", "c"], limit: 2 }, payload, mapRow))
      .toEqual({ a: [3, 4], b: [], c: [] });
  });

  test("a task whose rows cannot be read maps to null and the others still read", () => {
    const db = messagesDb();
    const tails = readTaskMessageTails(db as never, { workspaceId: "w1", taskIds: ["a", "b"], limit: 2 }, {}, (taskId, row) => {
      if (taskId === "a") throw new Error("corrupt row");
      return mapRow(taskId, row);
    });
    expect(tails).toEqual({ a: null, b: [{ taskId: "b", content: "b1" }] });
  });
});
