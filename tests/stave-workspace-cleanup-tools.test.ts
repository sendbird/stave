import { describe, expect, test } from "bun:test";
import type { StaveMcpCaller } from "../electron/main/stave-mcp-caller";
import { registerWorkspaceCleanupTools, selectWorkspaceCleanupRows, WORKSPACE_CLEANUP_TOOL_NAMES } from "../electron/main/stave-workspace-cleanup-tools";
import { isAlwaysAllowedStaveLocalMcpTool, isPromptFreeStaveLocalMcpTool } from "../electron/providers/stave-local-mcp-approval";
import { DENIED_READ_ONLY_DELEGATION_STAVE_TOOLS, READ_ONLY_DELEGATION_STAVE_TOOLS } from "../src/lib/runs/read-only-delegation";
import type { SubAgentWorktreeRow, WorkspaceCleanupActArgs, WorkspaceCleanupRow, WorkspaceTidyArgs, WorkspaceTidyReport } from "../src/lib/workspace-cleanup-contract";

const REPO = "/tmp/project";
const row = (patch: Partial<WorkspaceCleanupRow>): WorkspaceCleanupRow => ({ id: "w1", repositoryPath: REPO, repositoryName: "project", name: "Fix search",
  path: `${REPO}/.stave/workspaces/fix-search`, branch: "fix/search", archived: false, branchOnly: false, readOnly: false, archivedAt: null,
  lastActive: null, blockers: [], reasons: ["prMerged"], bytes: null, branchDeletable: true, ...patch });

type Handler = (input: Record<string, unknown>) => Promise<{ structuredContent: Record<string, unknown> }>;
function fakeServer() {
  const tools = new Map<string, { description: string; handler: Handler }>();
  return { tools, registerTool: (name: string, config: { description: string }, handler: Handler) => { tools.set(name, { description: config.description, handler }); } };
}

const TIDY_REPORT: WorkspaceTidyReport = { repositoryPath: REPO,
  archived: [{ workspaceId: "w1", name: "Fix search", branch: "fix/search", evidence: "pullRequest" }],
  left: [{ id: "w2", name: "Draft", branch: "draft", reason: "uncommittedChanges", detail: "changedFiles" }] };

function setup(rows: WorkspaceCleanupRow[], result: { ok: boolean; reason: string | null } = { ok: true, reason: null }, subAgentWorktrees: SubAgentWorktreeRow[] = [], tidyReport: unknown = TIDY_REPORT) {
  const server = fakeServer();
  const acts: WorkspaceCleanupActArgs[] = [];
  const tidies: WorkspaceTidyArgs[] = [];
  const previewRequests: unknown[] = [];
  let caller: StaveMcpCaller = { kind: "external" };
  const list = async () => ({ rows, subAgentWorktrees, policy: { merged: { enabled: false, value: 1 }, inactive: { enabled: false, value: 30 }, archived: { enabled: false, value: 30 }, maximum: { enabled: false, value: 10 } }, recent: [] });
  registerWorkspaceCleanupTools(server as never, {
    list,
    preview: async (args) => { previewRequests.push(args); return list(); },
    act: async (args) => { acts.push(args); return { ...result, workspaceId: args.workspaceId, action: args.action, workspaceName: "Fix search" }; },
    resolveCaller: async () => caller,
    restore: async (args) => { acts.push({ ...args, action: "restore" }); return { ...result, workspaceId: args.workspaceId, action: "restore", readOnly: false }; },
    tidy: async (args) => { tidies.push(args); return tidyReport; },
  });
  return { tools: server.tools, acts, previewRequests, tidies, setCaller: (next: StaveMcpCaller) => { caller = next; } };
}

describe("workspace cleanup MCP tools", () => {
  test("a delegated subagent's workspace says its parent and what keeps it, in the list and the preview", async () => {
    const subagent = { parentWorkspaceId: "w-parent", parentName: "Parent work", kept: ["subagentResultPending"] };
    const { tools } = setup([row({ id: "w-child", subagent }), row({})]);
    for (const preview of [false, true]) {
      const listed = (await tools.get("stave_list_workspace_cleanup")!.handler({ preview })).structuredContent.workspaces as Array<Record<string, unknown>>;
      expect(listed.find((entry) => entry.workspaceId === "w-child")?.subagent).toEqual(subagent);
      expect(listed.find((entry) => entry.workspaceId === "w1")).not.toHaveProperty("subagent");
    }
  });

  test("lists workspaces with their blockers and finished signs, leaving out branches, archived workspaces and other projects", async () => {
    const { tools } = setup([row({}), row({ id: "w2", blockers: ["changedFiles"], reasons: [] }), row({ id: "w3", archived: true }),
      row({ id: "branch:old", branchOnly: true }), row({ id: "w4", repositoryPath: "/tmp/other" })]);
    const listed = (await tools.get("stave_list_workspace_cleanup")!.handler({ repositoryPath: `${REPO}/` })).structuredContent.workspaces as Array<Record<string, unknown>>;
    expect(listed.map((entry) => entry.workspaceId)).toEqual(["w1", "w2"]);
    expect(listed[0]).toMatchObject({ workspaceId: "w1", repositoryPath: REPO, branch: "fix/search", blockers: [], reasons: ["prMerged"], branchDeletable: true });
    expect(listed[1]).toMatchObject({ blockers: ["changedFiles"] });
    const all = (await tools.get("stave_list_workspace_cleanup")!.handler({ includeArchived: true })).structuredContent.workspaces as Array<Record<string, unknown>>;
    expect(all.map((entry) => entry.workspaceId)).toEqual(["w1", "w2", "w3", "w4"]);
  });

  test("archives through the host's cleanup action and never asks for a permanent delete, saved changes or a forced branch deletion", async () => {
    const { tools, acts } = setup([row({})]);
    const archived = await tools.get("stave_archive_workspace")!.handler({ repositoryPath: REPO, workspaceId: "w1", deleteBranch: true });
    expect(archived.structuredContent).toEqual({ archived: true, workspaceId: "w1", workspaceName: "Fix search", reason: null });
    await tools.get("stave_archive_workspace")!.handler({ repositoryPath: REPO, workspaceId: "w1" });
    expect(acts).toEqual([
      { action: "archive", repositoryPath: REPO, workspaceId: "w1", deleteBranch: true },
      { action: "archive", repositoryPath: REPO, workspaceId: "w1" },
    ]);
  });

  test("returns the host's refusal with its blocker codes", async () => {
    const { tools } = setup([row({})], { ok: false, reason: "changedFiles,unpushedCommits" });
    expect((await tools.get("stave_archive_workspace")!.handler({ repositoryPath: REPO, workspaceId: "w1" })).structuredContent)
      .toEqual({ archived: false, workspaceId: "w1", workspaceName: "Fix search", reason: "changedFiles,unpushedCommits" });
  });

  test("reading is allowed everywhere; archiving and tidying ask for approval and are denied to read-only runs", () => {
    expect([...WORKSPACE_CLEANUP_TOOL_NAMES]).toEqual(["stave_list_workspace_cleanup", "stave_archive_workspace", "stave_restore_workspace", "stave_tidy_workspaces"]);
    expect(isAlwaysAllowedStaveLocalMcpTool("stave_list_workspace_cleanup")).toBe(true);
    expect(READ_ONLY_DELEGATION_STAVE_TOOLS).toContain("stave_list_workspace_cleanup");
    for (const tool of ["stave_archive_workspace", "stave_restore_workspace", "stave_tidy_workspaces"]) {
      expect(isAlwaysAllowedStaveLocalMcpTool(tool)).toBe(false);
      // Tidy follows archive in every permission mode, including the read-only one that denies both.
      for (const mode of ["auto", "dontAsk"] as const) expect(isPromptFreeStaveLocalMcpTool(tool, mode)).toBe(isPromptFreeStaveLocalMcpTool("stave_archive_workspace", mode));
      expect(isPromptFreeStaveLocalMcpTool(tool, "dontAsk")).toBe(false);
      expect(DENIED_READ_ONLY_DELEGATION_STAVE_TOOLS).toContain(tool);
      expect(READ_ONLY_DELEGATION_STAVE_TOOLS as readonly string[]).not.toContain(tool);
    }
  });

  test("returns the host refusal for a restore with a saved setup command", async () => {
    const { tools, acts } = setup([row({ archived: true })], { ok: false, reason: "preparationRequiresUser" });
    const restored = await tools.get("stave_restore_workspace")!.handler({ repositoryPath: REPO, workspaceId: "w1" });
    expect(restored.structuredContent).toMatchObject({ restored: false, workspaceId: "w1", reason: "preparationRequiresUser" });
    expect(acts).toEqual([{ action: "restore", repositoryPath: REPO, workspaceId: "w1" }]);
  });

  test("the registered restore handler rejects read-only turns before calling the host", async () => {
    const { tools, acts, setCaller } = setup([row({ archived: true })]);
    const grant = { taskId: "task", turnId: "turn", workspaceId: "w2", providerId: "codex" } as const;
    const handler = tools.get("stave_restore_workspace")!.handler;
    const target = { repositoryPath: REPO, workspaceId: "w1" };
    setCaller({ kind: "turn", grant: { ...grant, autonomy: "read-only" } });
    await expect(handler(target)).rejects.toThrow("Read-only turns cannot restore workspaces.");
    expect(acts).toEqual([]);

    setCaller({ kind: "turn", grant: { ...grant, autonomy: "ask" } });
    expect((await handler(target)).structuredContent).toMatchObject({ restored: true });
    expect(acts).toEqual([{ ...target, action: "restore" }]);
  });

  test("tidy asks the host once for the whole project and returns its report", async () => {
    const { tools, tidies, acts } = setup([row({})]);
    const tidied = await tools.get("stave_tidy_workspaces")!.handler({ repositoryPath: REPO });
    expect(tidies).toEqual([{ repositoryPath: REPO }]);
    expect(tidied.structuredContent).toEqual({ dryRun: false, ...TIDY_REPORT });
    // The tool decides nothing itself: no list, no per-workspace action.
    expect(acts).toEqual([]);
    expect(tools.get("stave_tidy_workspaces")!.description).toContain("dryRun");
    expect(tools.get("stave_tidy_workspaces")!.description).toContain("deletes no branch");
  });

  test("tidy refuses a host answer that claims to have deleted a branch", async () => {
    const { tools } = setup([row({})], undefined, [], { ...TIDY_REPORT, deletedBranches: [{ branch: "old/branch", evidence: "content" }] });
    await expect(tools.get("stave_tidy_workspaces")!.handler({ repositoryPath: REPO })).rejects.toThrow();
  });

  test("a tidy dry run is passed to the host and marked in the result", async () => {
    const { tools, tidies } = setup([row({})]);
    const planned = await tools.get("stave_tidy_workspaces")!.handler({ repositoryPath: REPO, dryRun: true });
    expect(tidies).toEqual([{ repositoryPath: REPO, dryRun: true }]);
    expect(planned.structuredContent).toEqual({ dryRun: true, ...TIDY_REPORT });
  });

  test("tidy refuses a host answer that is not a tidy report", async () => {
    const { tools } = setup([row({})], undefined, [], { ...TIDY_REPORT, left: [{ ...TIDY_REPORT.left[0], reason: "tooOld" }] });
    await expect(tools.get("stave_tidy_workspaces")!.handler({ repositoryPath: REPO })).rejects.toThrow();
  });

  test("lists sub-agent worktrees read-only and offers no tool that removes them", async () => {
    const agent = (patch: Partial<SubAgentWorktreeRow>): SubAgentWorktreeRow => ({ repositoryPath: REPO, repositoryName: "project", path: `${REPO}/.claude/worktrees/agent-a1`,
      name: "agent-a1", branch: "worktree-agent-a1", head: "abc", lastModified: "2026-11-01T00:00:00.000Z", blockers: [], bytes: 10, ...patch });
    const { tools, acts } = setup([row({})], undefined, [agent({}), agent({ path: "/tmp/other/.claude/worktrees/agent-b", repositoryPath: "/tmp/other", blockers: ["changedFiles"] })]);
    const listed = (await tools.get("stave_list_workspace_cleanup")!.handler({ repositoryPath: REPO })).structuredContent.subAgentWorktrees;
    expect(listed).toEqual([{ repositoryPath: REPO, path: `${REPO}/.claude/worktrees/agent-a1`, branch: "worktree-agent-a1", lastModified: "2026-11-01T00:00:00.000Z", blockers: [] }]);
    expect([...tools.keys()]).toEqual([...WORKSPACE_CLEANUP_TOOL_NAMES]);
    expect(acts).toEqual([]);
  });

  test("preview forwards the scope and returns measurements and blockers without calling an action", async () => {
    const preview = {
      dirty: true, branchMerge: "unmerged" as const, pullRequest: "merged" as const,
      disk: { bytes: 1024, partial: true, status: "measured" as const, measuredAt: "2026-11-25T00:00:00Z" },
    };
    const { tools, acts, previewRequests } = setup([row({ preview, blockers: ["changedFiles", "runningTurn"] })]);
    const report = await tools.get("stave_list_workspace_cleanup")!.handler({ repositoryPath: REPO, includeArchived: true, preview: true });
    expect(previewRequests).toEqual([{ repositoryPath: REPO, includeArchived: true }]);
    expect(report.structuredContent.workspaces).toMatchObject([{ preview, blockers: ["changedFiles", "runningTurn"] }]);
    expect(acts).toEqual([]);
  });

  test("filters by comparable project path", () => {
    expect(selectWorkspaceCleanupRows([row({})], { repositoryPath: "/tmp/project" })).toHaveLength(1);
    expect(selectWorkspaceCleanupRows([row({})], { repositoryPath: "/tmp/projects" })).toHaveLength(0);
  });
});

test("task cleanup is caller scoped, offers review only on request and never falls back to project cleanup", async () => {
  const server = fakeServer();
  const calls: boolean[] = [];
  const unexpected = async () => { throw new Error("Unexpected project operation"); };
  registerWorkspaceCleanupTools(server as never, {
    list: unexpected, preview: unexpected, act: unexpected, tidy: unexpected,
    taskList: async suggest => {
      calls.push(suggest);
      const rule = { enabled: false, value: 1 };
      return { rows: [row({ blockers: ["taskProtected"] })], recent: [],
        policy: { merged: rule, inactive: rule, archived: rule, maximum: rule } };
    },
  });
  for (const args of [{ taskOnly: true, preview: true }, { suggestCleanup: true }]) {
    const result = await server.tools.get("stave_list_workspace_cleanup")!.handler(args);
    expect(result.structuredContent.workspaces).toMatchObject([{ workspaceId: "w1", blockers: ["taskProtected"] }]);
  }
  expect(calls).toEqual([false, true]);
});
