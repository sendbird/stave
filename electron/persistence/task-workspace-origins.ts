import { TaskWorkspaceHistory } from "./task-workspace-history";
import { randomUUID } from "node:crypto";
import { DELEGATED_TASK_DETACHED_REASON, DELEGATED_TASK_RUN_KIND } from "../../src/lib/runs/delegated-task";
import type { SidebarWorkspaceLink } from "../../src/lib/workspace-delegation-tree";
import type { PersistenceRepositoryRegistryEntry } from "./types";

interface Database {
  exec(sql: string): unknown;
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
  };
}

export interface WorkspaceOrigin {
  parentTaskId: string;
  parentWorkspaceId: string;
  source: "create" | "independent" | "delegate";
}

interface Checkout {
  workspaceId: string;
  repositoryPath: string;
  path: string;
  branch: string;
}

export interface TaskWorkspaceMember extends Checkout {
  parentWorkspaceId: string;
  protected: boolean;
  archived: boolean;
  depth: number;
}

interface TaskEdge {
  taskId: string;
  workspaceId: string;
  detached: number;
  delegated: number;
}

/** A creation attempt is recorded before Git runs, even when no child task
 * ever starts. Only completed registrations can authorize cleanup. Creating a
 * task in someone else's workspace never transfers ownership of that workspace.
 */
export class TaskWorkspaceOrigins {
  private readonly history: TaskWorkspaceHistory;

  constructor(private readonly db: Database) {
    this.history = new TaskWorkspaceHistory(db);
    db.exec(`
      CREATE TABLE IF NOT EXISTS task_workspace_origins (
        request_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL,
        parent_workspace_id TEXT NOT NULL, parent_task_id TEXT NOT NULL,
        source TEXT NOT NULL, repository_path TEXT NOT NULL, path TEXT NOT NULL,
        branch TEXT NOT NULL, created_at TEXT NOT NULL, registered INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_origins_workspace ON task_workspace_origins(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_workspace_origins_parent ON task_workspace_origins(parent_task_id);
      CREATE TABLE IF NOT EXISTS spawned_tasks (
        parent_task_id TEXT NOT NULL, workspace_id TEXT NOT NULL, task_id TEXT NOT NULL,
        PRIMARY KEY(parent_task_id, workspace_id, task_id)
      );
    `);
  }

  reserve(args: Checkout & WorkspaceOrigin) {
    const requestId = randomUUID();
    this.db.prepare(`INSERT INTO task_workspace_origins
      (workspace_id, request_id, parent_workspace_id, parent_task_id, source, repository_path, path, branch, created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(args.workspaceId, requestId, args.parentWorkspaceId, args.parentTaskId,
      args.source, args.repositoryPath, args.path, args.branch, new Date().toISOString());
    return requestId;
  }

  registered(requestId: string) {
    this.db.prepare("UPDATE task_workspace_origins SET registered = 1 WHERE request_id = ?").run(requestId);
  }

  discard(requestId: string) {
    this.db.prepare("DELETE FROM task_workspace_origins WHERE request_id = ? AND registered = 0").run(requestId);
  }

  spawn(parentTaskId: string, workspaceId: string, taskId: string) {
    this.db.prepare("INSERT OR IGNORE INTO spawned_tasks VALUES (?, ?, ?)").run(parentTaskId, workspaceId, taskId);
  }

  /** Sidebar-only links. A real delegation supersedes its reservation, even
   * after detachment. Never feed these into the unattended delegation sweep. */
  sidebarLinks(): SidebarWorkspaceLink[] {
    return this.db.prepare(`SELECT o.workspace_id AS childWorkspaceId, o.parent_workspace_id AS parentWorkspaceId,
        o.parent_task_id AS parentTaskId, o.created_at AS createdAt, 'creation' AS source
      FROM task_workspace_origins o JOIN workspace_meta m ON m.id = o.workspace_id
      WHERE o.source != 'independent' AND o.registered = 1
        AND NOT EXISTS (SELECT 1 FROM workspace_archives a WHERE a.workspace_id IN (o.workspace_id, o.parent_workspace_id))
        AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.kind = ? AND r.origin_kind = 'task' AND r.origin_id = o.parent_task_id
          AND r.workspace_id = o.workspace_id)
      ORDER BY o.created_at`).all(DELEGATED_TASK_RUN_KIND) as SidebarWorkspaceLink[];
  }

  private registeredCheckouts() {
    const row = this.db.prepare("SELECT value_json FROM app_state WHERE key = 'project_registry'").get() as { value_json: string } | undefined;
    const registry: PersistenceRepositoryRegistryEntry[] = row ? JSON.parse(row.value_json) : [];
    const checkouts = new Map<string, Checkout & { archived: boolean }>();
    for (const repo of registry) {
      for (const { id } of repo.workspaces) {
        checkouts.set(id, { workspaceId: id, repositoryPath: repo.repositoryPath, path: repo.workspacePathById[id] ?? "",
          branch: repo.workspaceBranchById[id] ?? "", archived: false });
      }
    }
    const archives = this.db.prepare(`SELECT workspace_id AS workspaceId, repository_path AS repositoryPath,
      path, branch FROM workspace_archives`).all() as Checkout[];
    for (const item of archives) checkouts.set(item.workspaceId, { ...item, archived: true });
    return checkouts;
  }

  /** Walk task edges, not entire workspaces: sibling tasks in the same
   * checkout must never inherit one another's descendants. */
  forTask(taskId: string): TaskWorkspaceMember[] {
    const checkouts = this.registeredCheckouts();
    const taskLocation = this.db.prepare(`SELECT m.id FROM workspace_meta m JOIN tasks t ON t.id = m.id || ':' || ?`);
    const roots = taskLocation.all(taskId) as { id: string }[];
    if (roots.length !== 1) return [];
    const root = roots[0]!.id;
    const origins = this.db.prepare(`SELECT o.workspace_id AS workspaceId, o.repository_path AS repositoryPath,
      o.path, o.branch, o.source, o.registered FROM task_workspace_origins o
      WHERE o.parent_task_id = ? AND o.parent_workspace_id = ?
        AND NOT EXISTS (SELECT 1 FROM workspace_deletions d WHERE d.workspace_id = o.workspace_id)
        AND (o.registered = 1 OR NOT EXISTS (SELECT 1 FROM task_workspace_origins done
          WHERE done.workspace_id = o.workspace_id AND done.registered = 1)) ORDER BY o.created_at`);
    const edges = this.db.prepare(`SELECT r.workspace_id AS workspaceId, r.task_id AS taskId, 1 AS delegated,
        (s.status = 'cancelled' AND COALESCE(s.error,'') = ?) AS detached
      FROM runs r JOIN run_steps s ON s.run_id = r.id
      WHERE r.kind = ? AND r.origin_kind = 'task' AND r.origin_id = ? AND r.task_id IS NOT NULL
      UNION ALL SELECT workspace_id, task_id, 0, 0 FROM spawned_tasks WHERE parent_task_id = ?`);
    const members = new Map<string, TaskWorkspaceMember>();
    const visited = new Set<string>();
    const queue = [{ taskId, workspaceId: root, depth: 0 }];
    for (const parent of queue) {
      const key = parent.workspaceId + ":" + parent.taskId;
      if (visited.has(key)) continue;
      visited.add(key);
      const children = edges.all(DELEGATED_TASK_DETACHED_REASON, DELEGATED_TASK_RUN_KIND, parent.taskId, parent.taskId) as TaskEdge[];
      const creations = origins.all(parent.taskId, parent.workspaceId) as (Checkout & { source: WorkspaceOrigin["source"]; registered: number })[];
      const excluded = new Set(children.filter(child => child.detached).map(child => child.workspaceId));
      for (const item of creations) {
        if (item.workspaceId === root || item.workspaceId === parent.workspaceId) continue;
        const current = checkouts.get(item.workspaceId);
        if (item.source === "independent") excluded.add(item.workspaceId);
        const stale = !item.registered || !current || item.path !== current.path ||
          item.repositoryPath !== current.repositoryPath || item.branch !== current.branch;
        members.set(item.workspaceId, {
          workspaceId: item.workspaceId, repositoryPath: item.repositoryPath, branch: item.branch, path: item.path,
          parentWorkspaceId: parent.workspaceId, depth: parent.depth + 1, archived: current?.archived ?? false,
          protected: stale || excluded.has(item.workspaceId),
        });
      }
      for (const child of children) {
        const current = checkouts.get(child.workspaceId);
        const ownWorkspace = child.workspaceId !== parent.workspaceId && child.workspaceId !== root;
        // Delegations that predate creation records are still authoritative.
        if (ownWorkspace && current && child.delegated && !members.has(child.workspaceId)) {
          members.set(child.workspaceId, { ...current, parentWorkspaceId: parent.workspaceId,
            depth: parent.depth + 1, protected: Boolean(child.detached) });
        }
        if (!child.detached && !(ownWorkspace && excluded.has(child.workspaceId))) {
          queue.push({ taskId: child.taskId, workspaceId: child.workspaceId, depth: parent.depth + Number(ownWorkspace) });
        }
      }
    }
    for (const parent of queue) {
      for (const hint of this.history.read(parent.workspaceId, parent.taskId)) {
        const current = checkouts.get(hint.workspaceId);
        if (!current || members.has(hint.workspaceId) || hint.workspaceId === root || hint.workspaceId === parent.workspaceId ||
            current.repositoryPath !== hint.repositoryPath || current.path !== hint.workspacePath || current.branch !== hint.branch) continue;
        members.set(hint.workspaceId, { ...current, depth: parent.depth + 1, protected: true, parentWorkspaceId: parent.workspaceId });
      }
    }
    const tasks = this.db.prepare("SELECT id FROM tasks WHERE workspace_id = ?");
    for (const item of members.values()) {
      if ((tasks.all(item.workspaceId) as { id: string }[]).some(task => !visited.has(task.id))) item.protected = true;
    }
    return [...members.values()];
  }
}
