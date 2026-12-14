import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ResultReviewStore } from "../electron/persistence/result-review-store";
import {
  ResultReviewSchema,
  ListResultReviewsArgsSchema,
  SetResultReviewedArgsSchema,
  SetResultsReviewedArgsSchema,
} from "../src/lib/reviews/result-review";

let db: Database;
let databaseDirectory: string | null = null;
const scope = {
  repositoryPath: "/tmp/project",
  workspaceId: "workspace",
  taskId: "task",
  turnId: "turn",
};
function insert(id = "result", turn = "turn", readAt: string | null = null) {
  db.prepare(
    `INSERT INTO notifications VALUES (?, 'task.turn_completed', 'Result', 'Summary',
    '/tmp/project', 'Project', 'workspace', 'Workspace', 'task', 'Task', ?, '2026-09-05T00:00:00Z', ?, NULL)`,
  ).run(id, turn, readAt);
}
function createNotificationsTable() {
  db.exec(`CREATE TABLE notifications (id TEXT PRIMARY KEY, kind TEXT, title TEXT, body TEXT,
    project_path TEXT, project_name TEXT, workspace_id TEXT, workspace_name TEXT,
    task_id TEXT, task_title TEXT, turn_id TEXT, created_at TEXT, read_at TEXT, payload_json TEXT)`);
}
function insertScoped(args: {
  id: string;
  turnId?: string;
  repositoryPath?: string;
  workspaceId?: string;
  taskId?: string;
  createdAt?: string;
  failed?: boolean;
}) {
  db.prepare(`INSERT INTO notifications
    (id, kind, title, body, project_path, project_name, workspace_id, workspace_name, task_id, task_title, turn_id, created_at)
    VALUES (?, ?, 'Result', 'Summary', ?, 'Project', ?, 'Workspace', ?, 'Task', ?, ?)`)
    .run(args.id, args.failed ? "task.turn_failed" : "task.turn_completed",
      args.repositoryPath ?? scope.repositoryPath, args.workspaceId ?? scope.workspaceId,
      args.taskId ?? scope.taskId, args.turnId ?? args.id, args.createdAt ?? "2026-09-05T00:00:00Z");
}
beforeEach(() => {
  db = new Database(":memory:");
  createNotificationsTable();
});
afterEach(() => {
  db.close();
  if (databaseDirectory) rmSync(databaseDirectory, { recursive: true, force: true });
  databaseDirectory = null;
});

describe("durable result review", () => {
  test("latest-per-task survives database reopen and cleanup without resurrecting an old failure after reading its successor", () => {
    db.close();
    databaseDirectory = mkdtempSync(path.join(tmpdir(), "stave-result-review-"));
    const filename = path.join(databaseDirectory, "results.sqlite");
    db = new Database(filename);
    createNotificationsTable();
    const store = new ResultReviewStore(db);
    insertScoped({ id: "failure", failed: true });
    insertScoped({ id: "success", createdAt: "2026-09-06T00:00:00Z" });
    const latestScope = { ...scope, turnId: "success" };
    expect(store.list({ latestPerTask: true, pendingOnly: true }).results.map((row) => row.id)).toEqual(["success"]);
    store.setReviewed({ ...latestScope, reviewed: true });
    db.exec("DELETE FROM notifications");
    db.close();
    db = new Database(filename);
    const reopened = new ResultReviewStore(db);
    expect(reopened.list({ latestPerTask: true, pendingOnly: true })).toEqual({ results: [], total: 0, hasMore: false });
    expect(reopened.list({ pendingOnly: true }).results.map((row) => row.id)).toEqual(["failure"]);
    expect(reopened.list().total).toBe(2);
    reopened.setReviewed({ ...latestScope, reviewed: false });
    expect(reopened.list({ latestPerTask: true, pendingOnly: true }).results.map((row) => row.id)).toEqual(["success"]);
    expect(reopened.list().total).toBe(2);
  });

  test("latest selection keeps repository, workspace and task ownership separate with a deterministic id tie-break", () => {
    const store = new ResultReviewStore(db);
    insertScoped({ id: "tie-Z" });
    insertScoped({ id: "tie-a" });
    insertScoped({ id: "other-project", repositoryPath: "/tmp/other-project" });
    insertScoped({ id: "other-workspace", workspaceId: "other-workspace" });
    insertScoped({ id: "other-task", taskId: "other-task" });
    const page = store.list({ latestPerTask: true });
    expect(page.total).toBe(4);
    expect(page.results.map((row) => row.id)).toEqual(["tie-a", "other-workspace", "other-task", "other-project"]);
    expect(store.list({ latestPerTask: true, workspaceId: "workspace", taskId: "task" }).results.map((row) => row.id)).toEqual(["tie-a", "other-project"]);
    // A caller asking for an old turn cannot make it the task's latest turn.
    expect(store.list({ latestPerTask: true, turnId: "tie-Z" }).total).toBe(0);
    expect(store.list({ turnId: "tie-Z" }).total).toBe(1);
  });

  test("latest selection precedes pending filtering and pagination while preserving full result history", () => {
    const store = new ResultReviewStore(db);
    insertScoped({ id: "a-old", taskId: "a", failed: true });
    insertScoped({ id: "a-new", taskId: "a", createdAt: "2026-09-06T00:00:00Z" });
    insertScoped({ id: "b-old", taskId: "b", createdAt: "2026-09-07T00:00:00Z" });
    insertScoped({ id: "b-new", taskId: "b", createdAt: "2026-09-08T00:00:00Z", failed: true });
    insertScoped({ id: "c-new", taskId: "c", createdAt: "2026-09-09T00:00:00Z" });
    store.setReviewed({ ...scope, taskId: "a", turnId: "a-new", reviewed: true });
    const first = store.list({ latestPerTask: true, pendingOnly: true, limit: 1 });
    expect(first.results.map((row) => row.id)).toEqual(["c-new"]);
    expect(first.total).toBe(2);
    expect(first.hasMore).toBe(true);
    const second = store.list({ latestPerTask: true, pendingOnly: true, limit: 1, offset: 1 });
    expect(second.results.map((row) => row.id)).toEqual(["b-new"]);
    expect(second.total).toBe(2);
    expect(second.hasMore).toBe(false);
    expect(store.list({ latestPerTask: false }).total).toBe(5);
  });

  test("validates latest-per-task at the shared IPC boundary", () => {
    expect(ListResultReviewsArgsSchema.parse({ latestPerTask: true, pendingOnly: true })).toEqual({ latestPerTask: true, pendingOnly: true });
    expect(ListResultReviewsArgsSchema.parse({ latestPerTask: false })).toEqual({ latestPerTask: false });
    expect(ListResultReviewsArgsSchema.safeParse({ latestPerTask: "true" }).success).toBe(false);
    expect(ListResultReviewsArgsSchema.safeParse({ latestPerTask: 1 }).success).toBe(false);
  });

  test("keeps captured evidence immutable through replay, cleanup and restart", () => {
    const store = new ResultReviewStore(db);
    const evidence = {
      messageId: "answer-1",
      providerId: "codex",
      model: "model",
      answer: "The original result",
      answerTruncated: false,
      files: ["src/result.ts"],
      filesTruncated: false,
      snapshots: [
        {
          filePath: "src/result.ts",
          oldContent: "Before",
          newContent: "Captured output",
          status: "accepted",
          truncated: false,
        },
      ],
      snapshotsTruncated: false,
    };
    const write = (id: string, answer: string) =>
      db
        .prepare(
          `INSERT INTO notifications
      (id, kind, title, body, project_path, workspace_id, task_id, turn_id, created_at, payload_json)
      VALUES (?, 'task.turn_completed', 'Result', 'Finished', '/tmp/project', 'workspace', 'task', 'turn', '2026-09-05T00:00:00Z', ?)`,
        )
        .run(id, JSON.stringify({ resultEvidence: { ...evidence, answer } }));
    write("original", evidence.answer);
    expect(
      store.list({ includeEvidence: false }).results[0]?.evidence,
    ).toBeUndefined();
    expect(store.list({ includeEvidence: false }).total).toBe(1);
    expect(store.list().results[0]?.evidence).toEqual(evidence);
    store.setReviewed({ ...scope, reviewed: true });
    write("replayed", "A different answer must not replace this result");
    db.exec("DELETE FROM notifications");
    const reopened = new ResultReviewStore(db);
    expect(reopened.list().results[0]?.evidence).toEqual(evidence);
    expect(reopened.list().results[0]?.reviewedAt).toBeTruthy();
  });

  test("narrows to one run by turn id so evidence loads on demand", () => {
    const store = new ResultReviewStore(db);
    insert("first", "turn-1");
    insert("second", "turn-2");
    const page = store.list({ workspaceId: "workspace", taskId: "task", turnId: "turn-2", limit: 1 });
    expect(page.total).toBe(1);
    expect(page.hasMore).toBe(false);
    expect(page.results.map((row) => row.turnId)).toEqual(["turn-2"]);
    expect(store.list({ turnId: "missing" }).total).toBe(0);
  });

  test("migrates read outcomes as unreviewed and survives notification cleanup and restart", () => {
    insert("result", "turn", "2026-09-05T01:00:00Z");
    const store = new ResultReviewStore(db);
    expect(store.list({ pendingOnly: true }).total).toBe(1);
    db.exec("DELETE FROM notifications");
    const reopened = new ResultReviewStore(db);
    expect(reopened.list().results[0]?.reviewedAt).toBeNull();
    expect(reopened.list().results[0]?.summary).toBe("Summary");
  });

  test("captures future outcomes in the same transaction and rolls back a failed write", () => {
    const store = new ResultReviewStore(db);
    expect(() =>
      db.transaction(() => {
        insert();
        throw new Error("write aborted");
      })(),
    ).toThrow("write aborted");
    expect(store.list().total).toBe(0);
    insert();
    db.exec("UPDATE notifications SET read_at = '2026-09-05T01:00:00Z'");
    expect(store.list({ pendingOnly: true }).total).toBe(1);
  });

  test("acknowledges exactly one result, keeps retries idempotent and allows undo", () => {
    const store = new ResultReviewStore(db);
    insert();
    const first = store.setReviewed({ ...scope, reviewed: true });
    expect(first?.reviewedAt).toBeTruthy();
    expect(store.setReviewed({ ...scope, reviewed: true })).toEqual(first);
    insert("later", "turn-2");
    expect(
      store.list({ pendingOnly: true }).results.map((r) => r.turnId),
    ).toEqual(["turn-2"]);
    db.exec("DELETE FROM notifications");
    insert("replayed", "turn");
    expect(store.list().total).toBe(2);
    expect(store.list({ pendingOnly: true }).total).toBe(1);
    expect(
      store.setReviewed({ ...scope, reviewed: false })?.reviewedAt,
    ).toBeNull();
    expect(store.list({ pendingOnly: true }).total).toBe(2);
  });

  test("returns a reviewable scope from the saved list", () => {
    const store = new ResultReviewStore(db);
    insert();
    const row = ResultReviewSchema.parse(store.list({ pendingOnly: true }).results[0]);
    const args = SetResultReviewedArgsSchema.parse({
      repositoryPath: row.repositoryPath,
      workspaceId: row.workspaceId,
      taskId: row.taskId,
      turnId: row.turnId,
      reviewed: true,
    });
    expect(row.repositoryName).toBe("Project");
    expect(store.setReviewed(args)?.reviewedAt).toBeTruthy();
    expect(store.list({ pendingOnly: true }).total).toBe(0);
  });

  test("rejects wrong ownership, missing results and renderer supplied review timestamps", () => {
    const store = new ResultReviewStore(db);
    insert();
    for (const key of [
      "repositoryPath",
      "workspaceId",
      "taskId",
      "turnId",
    ] as const) {
      expect(
        store.setReviewed({ ...scope, [key]: "wrong", reviewed: true }),
      ).toBeNull();
    }
    expect(store.list({ pendingOnly: true }).total).toBe(1);
    expect(
      SetResultReviewedArgsSchema.safeParse({
        ...scope,
        reviewed: true,
        reviewedAt: "forged",
      }).success,
    ).toBe(false);
  });

  test("pages bounded summaries without losing the count or including interactions", () => {
    const store = new ResultReviewStore(db);
    for (let i = 0; i < 205; i++) insert(`result-${i}`, `turn-${i}`);
    db.prepare(
      `INSERT INTO notifications VALUES ('question','task.user_input_requested','Question','?',
      '/tmp/project','Project','workspace','Workspace','task','Task','question-turn','2026-09-05',NULL,NULL)`,
    ).run();
    const page = store.list({ limit: 200 });
    expect(page.results).toHaveLength(200);
    expect(page.total).toBe(205);
    expect(page.hasMore).toBe(true);
    expect(store.list({ offset: 200 }).results).toHaveLength(5);
    expect(store.list({ workspaceId: "elsewhere" }).total).toBe(0);
  });

  test("bulk review clears a queue, reports only real changes, and reopens", () => {
    const store = new ResultReviewStore(db);
    for (let i = 0; i < 3; i++) insert(`result-${i}`, `turn-${i}`);
    const scopes = [0, 1, 2].map((i) => ({ ...scope, turnId: `turn-${i}` }));

    expect(store.setManyReviewed({ scopes, reviewed: true })).toBe(3);
    expect(store.list({ pendingOnly: true }).total).toBe(0);

    // A repeat clear is not three more clears; the timestamp is already owned.
    const reviewedAt = store.list().results[0]?.reviewedAt;
    expect(store.setManyReviewed({ scopes, reviewed: true })).toBe(3);
    expect(store.list().results[0]?.reviewedAt).toBe(reviewedAt!);

    // An unknown scope must not be counted as cleared.
    expect(
      store.setManyReviewed({
        scopes: [{ ...scope, turnId: "missing" }],
        reviewed: true,
      }),
    ).toBe(0);

    expect(store.setManyReviewed({ scopes, reviewed: false })).toBe(3);
    expect(store.list({ pendingOnly: true }).total).toBe(3);
  });

  test("listed rows match the renderer contract so Bridge can clear them", () => {
    const store = new ResultReviewStore(db);
    insert();
    const [row] = store.list({ includeEvidence: false }).results;
    expect(ResultReviewSchema.safeParse(row).success).toBe(true);
    expect(row).toMatchObject({
      repositoryPath: "/tmp/project",
      repositoryName: "Project",
    });

    // Bridge's `Clear all` builds each scope from a listed row. A row whose
    // identity keys drift from the schema fails renderer validation before
    // the bulk write is ever sent.
    const args = SetResultsReviewedArgsSchema.parse({
      scopes: [
        {
          repositoryPath: row!.repositoryPath,
          workspaceId: row!.workspaceId,
          taskId: row!.taskId,
          turnId: row!.turnId,
        },
      ],
      reviewed: true,
    });
    expect(store.setManyReviewed(args)).toBe(1);
    expect(store.list({ pendingOnly: true }).total).toBe(0);
  });
});

test("an assignment retains its own latest result past 200 unrelated results and a reassignment", () => {
  const store = new ResultReviewStore(db);
  const start = "2026-09-03T00:00:00Z";
  const end = "2026-09-04T00:00:00Z";
  insertScoped({ id: "before", createdAt: "2026-09-02T00:00:00Z" });
  insertScoped({ id: "assigned", createdAt: start });
  insertScoped({ id: "other-repo", createdAt: start, repositoryPath: "/other" });
  insertScoped({ id: "other-workspace", createdAt: start, workspaceId: "elsewhere" });
  insertScoped({ id: "next-owner", createdAt: end });
  for (let i = 0; i < 201; ++i) insertScoped({ id: String(i), taskId: String(i) });
  const latestForAssignments = [{
    repositoryPath: scope.repositoryPath, workspaceId: scope.workspaceId, taskId: scope.taskId,
    start, end,
  }];
  const page = store.list({ latestForAssignments, limit: 5 });
  expect(page.results.map((row) => row.id)).toEqual(["assigned"]);
  expect(page.total).toBe(1);
  expect(store.list({ latestForAssignments: [] }).total).toBe(0);
  const current = { ...latestForAssignments[0]!, start: end, end: null };
  expect(store.list({ latestForAssignments: [...latestForAssignments, current], offset: 1 }).results.map((row) => row.id))
    .toEqual(["assigned"]);
});
