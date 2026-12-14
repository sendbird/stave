/**
 * Workspace cleanup tools for agents: the same archive the cleanup center and
 * Tars's "Clean up finished work" run, through the host's cleanup runtime, so
 * an agent cannot skip a check the user's own click goes through. Archive is
 * reversible: Stave keeps the workspace's tasks and history under Archived.
 * MCP can restore it without running a saved preparation command. Tidy runs that archive for
 * every workspace of one project the host finds finished, and keeps their
 * branches. Nothing here deletes a
 * workspace permanently or forces a branch deletion. Worktrees Claude Code
 * sub-agents left are listed read-only; only the user removes them, through
 * the cleanup dialog's confirmation.
 *
 * Used by: `electron/main/stave-mcp-server.ts`.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  WorkspaceCleanupListResultSchema,
  WorkspaceCleanupTargetSchema,
  type WorkspaceCleanupTarget,
  WorkspaceCleanupResultSchema,
  WorkspaceTidyReportSchema,
  type WorkspaceTidyArgs,
  type SubAgentWorktreeRow,
  WorkspaceCleanupPreviewArgsSchema,
  type WorkspaceCleanupPreviewArgs,
  type WorkspaceCleanupActArgs,
  type WorkspaceCleanupRow,
} from "../../src/lib/workspace-cleanup-contract";
import { normalizeComparablePath } from "../../src/lib/source-control-worktrees";
import type { StaveMcpCaller } from "./stave-mcp-caller";

export const WORKSPACE_CLEANUP_TOOL_NAMES = ["stave_list_workspace_cleanup", "stave_archive_workspace", "stave_restore_workspace", "stave_tidy_workspaces"] as const;

export interface WorkspaceCleanupToolHandlers {
  taskList?(suggest: boolean): Promise<unknown>;
  list(): Promise<unknown>;
  preview(args: WorkspaceCleanupPreviewArgs): Promise<unknown>;
  act(args: WorkspaceCleanupActArgs): Promise<unknown>;
  resolveCaller(): Promise<StaveMcpCaller>;
  restore(args: WorkspaceCleanupTarget): Promise<unknown>;
  tidy(args: WorkspaceTidyArgs): Promise<unknown>;
}

/** One row as the agent reads it: what it is, what blocks archiving it, and why it may be done. */
export function projectWorkspaceCleanupRow(row: WorkspaceCleanupRow) {
  return {
    workspaceId: row.id, repositoryPath: row.repositoryPath, name: row.name, branch: row.branch, path: row.path,
    archived: row.archived, lastActive: row.lastActive,
    ...(row.preview ? { preview: row.preview } : {}),
    /** Empty means the workspace can be archived now. */
    blockers: row.blockers,
    /** Signs that the work is finished, such as `branchMerged`, `prMerged` or `responsibilityEnded`. */
    reasons: row.reasons,
    /** With `deleteBranch`, archive also deletes the local branch only when this is true. */
    branchDeletable: row.branchDeletable,
    /** A delegated subagent's workspace: its parent and what keeps it from automatic cleanup. */
    ...(row.subagent ? { subagent: row.subagent } : {}),
  };
}

export function selectWorkspaceCleanupRows(rows: readonly WorkspaceCleanupRow[], filter: { repositoryPath?: string; includeArchived?: boolean }) {
  const repository = filter.repositoryPath ? normalizeComparablePath(filter.repositoryPath) : null;
  // A branch without a workspace has nothing to archive.
  return rows.filter((row) => !row.branchOnly && (filter.includeArchived || !row.archived) &&
    (!repository || normalizeComparablePath(row.repositoryPath) === repository)).map(projectWorkspaceCleanupRow);
}

/** Sub-agent worktrees as the agent reads them: no removal action exists for agents. */
export function selectSubAgentWorktrees(rows: readonly SubAgentWorktreeRow[], filter: { repositoryPath?: string }) {
  const repository = filter.repositoryPath ? normalizeComparablePath(filter.repositoryPath) : null;
  return rows.filter((row) => !repository || normalizeComparablePath(row.repositoryPath) === repository).map((row) => ({
    repositoryPath: row.repositoryPath, path: row.path, branch: row.branch, lastModified: row.lastModified,
    /** Empty means the user can remove it in the cleanup dialog now. */
    blockers: row.blockers,
    ...(row.preview ? { preview: row.preview } : {}),
  }));
}

function toStructuredResult<T>(value: T) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }], structuredContent: value };
}

export function registerWorkspaceCleanupTools(server: McpServer, handlers: WorkspaceCleanupToolHandlers) {
  server.registerTool(
    "stave_list_workspace_cleanup",
    {
      description:
        "List the workspaces of registered projects with what blocks archiving each one and why it may be finished. Read only. Set preview=true to measure disk and show merge, dirty state and in-use blockers without taking any cleanup action. A workspace with no blockers can be archived with `stave_archive_workspace`. An active workspace a delegated subagent created, whose parent workspace is also active, carries `subagent` with its parent workspace and the reasons Stave keeps it (`kept`), such as an answer the parent has not received yet. Archived rows and children of an archived parent omit it, as does a row whose delegation could not be read, so a missing `subagent` does not mean no subagent created the workspace. `subAgentWorktrees` lists worktrees Claude Code sub-agents left under `.claude/worktrees` with their blockers; no tool removes them, so ask the user to remove them in Clean up workspaces, which keeps their branches.",
      inputSchema: {
        taskOnly: z.boolean().optional().describe("List only workspaces created by this task and its descendants, including protected items. Uses task safety checks."),
        suggestCleanup: z.boolean().optional().describe("When work is complete, offer this task's archive preview in the composer. Implies taskOnly. Never archives anything."),
        repositoryPath: z.string().min(1).optional().describe("Only this project's workspaces. Omit for every registered project."),
        includeArchived: z.boolean().optional().describe("Also list workspaces that are already archived."),
        preview: z.boolean().optional().describe("Read-only preview with bounded disk measurements and merge and dirty checks."),
      },
    },
    async ({ repositoryPath, includeArchived, preview, taskOnly, suggestCleanup }) => {
      if (taskOnly || suggestCleanup) {
        if (!handlers.taskList) throw new Error("Task scope unavailable");
        const result = WorkspaceCleanupListResultSchema.parse(await handlers.taskList(Boolean(suggestCleanup)));
        return toStructuredResult({ workspaces: selectWorkspaceCleanupRows(result.rows, { repositoryPath, includeArchived }), subAgentWorktrees: [] });
      }
      const result = WorkspaceCleanupListResultSchema.parse(await (preview
        ? handlers.preview(WorkspaceCleanupPreviewArgsSchema.parse({ repositoryPath, includeArchived }))
        : handlers.list()));
      return toStructuredResult({ workspaces: selectWorkspaceCleanupRows(result.rows, { repositoryPath, includeArchived }),
        subAgentWorktrees: selectSubAgentWorktrees(result.subAgentWorktrees ?? [], { repositoryPath }) });
    },
  );

  server.registerTool(
    "stave_archive_workspace",
    {
      description:
        "Archive one workspace the way the cleanup center does: Stave removes its worktree and keeps its tasks and history under Archived, where the user can restore it. Stave refuses while the workspace has uncommitted changes or commits that are neither pushed nor already in the default branch (a squash merge counts), a running turn, run or script, an open terminal, something waiting on the user, unfinished Tars work or a draft pull request still open, or is the default or selected workspace; the refusal names each blocker. Nothing is deleted permanently. Archive only work that is finished and that the user asked you to clean up.",
      inputSchema: {
        repositoryPath: z.string().min(1).describe("The workspace's project root path, as `stave_list_workspace_cleanup` reports it."),
        workspaceId: z.string().min(1).describe("The workspace id to archive."),
        deleteBranch: z.boolean().optional().describe("Also delete its local branch. Stave deletes it only when it is merged or pushed and never forces the deletion. A squash-merged branch counts as merged when its changes are already in the default branch or its pull request merged."),
      },
    },
    async ({ repositoryPath, workspaceId, deleteBranch }) => {
      const result = WorkspaceCleanupResultSchema.parse(await handlers.act({ action: "archive", repositoryPath, workspaceId, ...(deleteBranch ? { deleteBranch: true } : {}) }));
      return toStructuredResult({
        archived: result.ok, workspaceId: result.workspaceId, workspaceName: result.workspaceName ?? null,
        // Comma-separated blocker or failure codes when it was refused.
        reason: result.reason,
      });
    },
  );

  server.registerTool(
    "stave_restore_workspace",
    {
      description:
        "Restore an archived workspace through Stave's cleanup center rules. Find its IDs with stave_list_workspace_cleanup and includeArchived. If restoration needs a saved setup command, ask the user to restore it in Stave. A missing branch can result in a read-only workspace.",
      inputSchema: WorkspaceCleanupTargetSchema,
      annotations: { idempotentHint: true, destructiveHint: false },
    },
    async (args) => {
      const caller = await handlers.resolveCaller();
      if (caller.kind === "turn" && caller.grant.autonomy === "read-only") {
        throw new Error("Read-only turns cannot restore workspaces.");
      }
      const result = WorkspaceCleanupResultSchema.parse(await handlers.restore(args));
      return toStructuredResult({
        restored: result.ok, workspaceId: result.workspaceId, workspaceName: result.workspaceName ?? null,
        ...(result.readOnly === undefined ? {} : { readOnly: result.readOnly }),
        reason: result.reason,
      });
    },
  );

  server.registerTool(
    "stave_tidy_workspaces",
    {
      description:
        "Tidy one project in a single call: archive every workspace whose work is finished and leave everything else untouched. Stave decides what is finished; do not pre-filter with `stave_list_workspace_cleanup`. A workspace is finished only when nothing stands in the way (not the default or selected workspace, no running turn, run or script, no open terminal, nothing waiting on the user, no pending publication or unfinished Tars work, no uncommitted files, no delegation still holding it) and there is evidence its own work shipped: its pull request merged into the default branch while the local branch is on that head or behind it, its changes are already in the default branch (a squash merge counts), or the default branch contains the branch and the last commit that was made on it. Age, an open pull request, a pull request merged into another branch and a pushed branch are not evidence, and a branch nobody committed to is left. Tidy deletes no branch and no archived workspace: an archived workspace keeps its branch and its history and can be restored. Archiving removes the checkout: an ignored folder whose name marks build, cache or test output (`dist`, `.cache`, `test-results`) goes with it, while Stave keeps a copy of every other ignored file, restores them with the workspace, and leaves the workspace (`ignoredFilesNotSaved`) when one of them cannot be copied (over 1 MB, or more than 50 files). Returns `archived` and `left`; each left row has a `reason` (`inUse`, `needsYou`, `uncommittedChanges`, `notMerged`, `noWorkOfItsOwn` or `checkFailed`) and the blocker or failure codes in `detail`. Set `dryRun` to get the same report without changing any ref, checkout, index or setting; the merge check can still leave unreferenced Git objects. Use it when the user asks to clean up or tidy finished workspaces; to delete local branches, the user confirms in Clean up workspaces.",
      inputSchema: {
        repositoryPath: z.string().min(1).describe("The project root path, as `stave_list_repositories` or `stave_list_workspace_cleanup` reports it."),
        dryRun: z.boolean().optional().describe("Report what would be archived and left without acting."),
      },
    },
    async ({ repositoryPath, dryRun }) => {
      const report = WorkspaceTidyReportSchema.parse(await handlers.tidy({ repositoryPath, ...(dryRun ? { dryRun: true } : {}) }));
      // With `dryRun`, `archived` is what a real run would do.
      return toStructuredResult({ dryRun: dryRun === true, ...report });
    },
  );
}
