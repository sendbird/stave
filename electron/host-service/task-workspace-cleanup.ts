import { existsSync, realpathSync } from "node:fs";
import type { WorkspaceCleanupActArgs, WorkspaceCleanupRow } from "../../src/lib/workspace-cleanup-contract";
import type { TaskWorkspaceMember as Membership } from "../persistence/task-workspace-origins";
import type { SqliteStore } from "../persistence/sqlite-store";
import { countDelegatedChildUniqueCommits } from "./delegated-workspace-cleanup";
import { assertWorkspaceArchiveFilesSafe } from "./workspace-archive-snapshot";
import type { MergeEvidenceGit } from "./workspace-branch-merge";

/** A task approval cannot be combined with the cleanup center's override or deletion options. */
export function isTaskArchive(args: WorkspaceCleanupActArgs) {
  return args.taskId && args.confirmedTaskHead && args.confirmedCheckout && !args.confirmedCheckout.linked &&
    args.action === "archive" && !args.force && !args.deleteBranch && !args.forceDeleteBranch &&
    !args.saveChanges && !args.keepWorktree && !args.archivedOnly;
}

export function createTaskWorkspaceCleanup(ports: {
  store: () => SqliteStore;
  git: MergeEvidenceGit;
  mergedByContent: (repositoryPath: string, tip: string, base: string, signal?: AbortSignal) => Promise<boolean>;
  held: (workspaceId: string, repositoryPath: string) => string | null;
}) {
  function reasons(row: WorkspaceCleanupRow, member: Membership | undefined) {
    if (!member || member.repositoryPath !== row.repositoryPath || member.path !== row.path ||
        member.branch !== row.branch || row.linkedWorktree || row.branchOnly || !row.branch) return ["ownershipChanged"];
    if (member.protected) return ["taskProtected"];
    return ports.held(row.id, row.repositoryPath)?.split(",") ?? [];
  }

  /** Check again synchronously at the archive write, after the Git checks. */
  function assertMembership(taskId: string, row: WorkspaceCleanupRow) {
    const members = ports.store().delegatedAnswers.taskWorkspaces(taskId);
    const blockers = reasons(row, members.find(item => item.workspaceId === row.id));
    if (members.some(item => item.parentWorkspaceId === row.id && !item.archived && !item.protected)) blockers.push("subagentHasNested");
    if (blockers.length) throw new Error(blockers.join(","));
  }

  async function head(row: WorkspaceCleanupRow, signal?: AbortSignal) {
    const result = await ports.git(row.path, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], signal);
    const sha = result.stdout.trim();
    if (!result.ok || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(sha)) throw new Error("checksUnavailable");
    return sha;
  }

  /** A pushed branch can still be unmerged. Conversely, the parent can contain local-only work. */
  async function check(row: WorkspaceCleanupRow, member: Membership, signal?: AbortSignal) {
    if (!existsSync(row.path)) throw new Error("ownershipChanged");
    const top = await ports.git(row.path, ["rev-parse", "--show-toplevel"], signal);
    if (!top.ok || realpathSync(top.stdout.trim()) !== realpathSync(row.path)) throw new Error("ownershipChanged");
    const taskHead = await head(row, signal);
    const repo = ports.store().loadRepositoryRegistry().find(item => item.repositoryPath === row.repositoryPath);
    if (!repo) throw new Error("ownershipChanged");
    const parentPath = repo.workspacePathById[member.parentWorkspaceId] ?? null;
    if (parentPath && existsSync(parentPath) && realpathSync(parentPath) === realpathSync(row.path)) throw new Error("ownershipChanged");
    const unique = await countDelegatedChildUniqueCommits((cwd, args) => ports.git(cwd, args, signal), {
      childPath: row.path, childBranch: row.branch, parentPath, defaultBranch: repo.defaultBranch || "main",
    });
    if (unique === null) throw new Error("checksUnavailable");
    // A local default branch may lag its remote-tracking ref.
    if (unique > 0 && !await ports.mergedByContent(row.repositoryPath, taskHead, repo.defaultBranch || "main", signal)) {
      throw new Error("taskUnmerged");
    }
    await assertWorkspaceArchiveFilesSafe(row.path);
    if (taskHead !== await head(row, signal)) throw new Error("ownershipChanged");
    return taskHead;
  }

  async function verify(taskId: string, row: WorkspaceCleanupRow, confirmedHead: string) {
    const member = ports.store().delegatedAnswers.taskWorkspaces(taskId).find(item => item.workspaceId === row.id);
    const blockers = reasons(row, member);
    if (!member || blockers.length) throw new Error(blockers.join(","));
    if (await check(row, member) !== confirmedHead) throw new Error("ownershipChanged");
  }

  async function preview(members: Membership[], rows: WorkspaceCleanupRow[], signal?: AbortSignal) {
    const byId = new Map(rows.map(row => [row.id, row]));
    const result: WorkspaceCleanupRow[] = [];
    const parents = new Set(members.filter(item => !item.protected && !item.archived).map(item => item.parentWorkspaceId));
    const blockedParents = new Set<string>();
    for (const member of [...members].sort((a, b) => b.depth - a.depth)) {
      signal?.throwIfAborted();
      const row = byId.get(member.workspaceId);
      if (!row) {
        if (!member.protected && !member.archived) blockedParents.add(member.parentWorkspaceId);
        result.push({
          id: member.workspaceId, repositoryPath: member.repositoryPath, repositoryName: member.repositoryPath,
          name: member.branch || member.workspaceId, path: member.path, branch: member.branch, archived: member.archived,
          archivedAt: null, readOnly: true, branchOnly: false, branchDeletable: false, lastActive: null, bytes: null,
          blockers: ["ownershipChanged"], reasons: [],
        });
        continue;
      }
      if (row.archived) { result.push(row); continue; }
      const blockers = new Set([...row.blockers, ...reasons(row, member)]);
      // A selected parent may follow its children in the same batch. The archive
      // write still refuses it while any associated child remains active.
      if (parents.has(row.id)) blockers.delete("subagentHasNested");
      if (blockedParents.has(row.id)) blockers.add("subagentHasNested");
      let taskHead: string | undefined;
      if (![...blockers].some(reason => reason !== "unpushedCommits")) {
        try {
          taskHead = await check(row, member, signal);
          blockers.delete("unpushedCommits");
        } catch (error) {
          blockers.add(error instanceof Error && /^[a-zA-Z]+$/.test(error.message) ? error.message : "checksUnavailable");
        }
      }
      if (blockers.size && !member.protected) blockedParents.add(member.parentWorkspaceId);
      result.push({ ...row, taskHead, blockers: [...blockers] });
    }
    signal?.throwIfAborted();
    return result;
  }

  return { preview, verify, assertMembership, head };
}
