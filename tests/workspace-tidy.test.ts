import { describe, expect, test } from "bun:test";
import { classifyTidyRow, parseMergedPullRequests, reflogLatestWork, reflogOwnCommits, tidyLeftReason, tidyReasonCodes, type TidyRowFacts } from "../electron/host-service/workspace-tidy";
import { createWorkspaceTidy, readMergedPullRequests, TIDY_PULL_REQUEST_BATCH_MIN, type WorkspaceTidyPorts } from "../electron/host-service/workspace-tidy-runtime";
import { describeWorkspaceTidyReport } from "@/components/layout/workspace-tidy";
import { i18n } from "@/i18n";
import { WORKSPACE_TIDY_LEFT_REASONS, WorkspaceCleanupStateSchema, WorkspaceTidyReportSchema, type WorkspaceCleanupActArgs, type WorkspaceCleanupRow, type WorkspaceTidyReport } from "@/lib/workspace-cleanup-contract";

const workspace = (patch: Partial<TidyRowFacts["row"]> = {}): TidyRowFacts["row"] => ({ archived: false, branchOnly: false, blockers: [], branch: "feat/work", ...patch });
const leftover = (patch: Partial<TidyRowFacts["row"]> = {}) => workspace({ branchOnly: true, ...patch });

describe("tidy classification", () => {
  test("a row is tidied only with nothing in the way and positive evidence", () => {
    for (const evidence of ["pullRequest", "content", "ancestry"] as const) {
      expect(classifyTidyRow({ row: workspace(), evidence: { evidence, reached: evidence === "ancestry" } })).toEqual({ kind: "tidy", action: "archive", evidence });
      expect(classifyTidyRow({ row: leftover(), evidence: { evidence, reached: evidence === "ancestry" } })).toEqual({ kind: "tidy", action: "deleteBranch", evidence });
    }
  });

  test("no evidence leaves the row: reached by the default branch without commits of its own, or not merged at all", () => {
    expect(classifyTidyRow({ row: workspace(), evidence: { evidence: null, reached: true } })).toEqual({ kind: "left", reason: "noWorkOfItsOwn", detail: null });
    expect(classifyTidyRow({ row: leftover(), evidence: { evidence: null, reached: true } })).toEqual({ kind: "left", reason: "noWorkOfItsOwn", detail: null });
    expect(classifyTidyRow({ row: workspace(), evidence: { evidence: null, reached: false } })).toEqual({ kind: "left", reason: "notMerged", detail: null });
    expect(classifyTidyRow({ row: workspace(), evidence: { evidence: null, reached: false, unreadable: true } })).toEqual({ kind: "left", reason: "checkFailed", detail: "checksUnavailable" });
    // Work that was reset away is named as such, whether or not the default branch reaches the branch.
    expect(classifyTidyRow({ row: workspace(), evidence: { evidence: null, reached: true, discarded: true } })).toEqual({ kind: "left", reason: "notMerged", detail: "discardedCommits" });
    expect(classifyTidyRow({ row: leftover(), evidence: { evidence: null, reached: false, discarded: true } })).toEqual({ kind: "left", reason: "notMerged", detail: "discardedCommits" });
  });

  test("a blocker wins over evidence, and evidence is not asked for while one stands", () => {
    const evidence = { evidence: "pullRequest", reached: false } as const;
    for (const [blocker, reason] of [["currentWorkspace", "inUse"], ["runningTurn", "inUse"], ["runningRun", "inUse"], ["scriptRunning", "inUse"], ["terminalOpen", "inUse"],
      ["responsibilityRunning", "inUse"], ["attention", "needsYou"], ["publicationPending", "needsYou"], ["changedFiles", "uncommittedChanges"],
      ["unpushedCommits", "notMerged"], ["unreachableCommits", "notMerged"], ["ownershipChanged", "checkFailed"], ["checksUnavailable", "checkFailed"]] as const) {
      expect(classifyTidyRow({ row: workspace({ blockers: [blocker] }), evidence })).toEqual({ kind: "left", reason, detail: blocker });
      expect(classifyTidyRow({ row: workspace({ blockers: [blocker] }) })).toEqual({ kind: "left", reason, detail: blocker });
    }
    expect(classifyTidyRow({ row: workspace() })).toEqual({ kind: "needsEvidence" });
  });

  test("a delegated child its delegation still holds is left even with evidence", () => {
    const evidence = { evidence: "content", reached: false } as const;
    expect(classifyTidyRow({ row: workspace(), held: "subagentActive", evidence })).toEqual({ kind: "left", reason: "inUse", detail: "subagentActive" });
    expect(classifyTidyRow({ row: workspace(), held: "subagentResultPending,subagentHasNested", evidence })).toEqual({ kind: "left", reason: "inUse", detail: "subagentResultPending,subagentHasNested" });
    expect(classifyTidyRow({ row: workspace(), held: "subagentRestored", evidence })).toEqual({ kind: "left", reason: "needsYou", detail: "subagentRestored" });
    expect(classifyTidyRow({ row: workspace(), held: null, evidence }).kind).toBe("tidy");
  });

  test("a leftover branch's unpushed commits wait for evidence; a workspace's are final", () => {
    expect(classifyTidyRow({ row: leftover({ blockers: ["unpushedCommits"] }) })).toEqual({ kind: "needsEvidence" });
    expect(classifyTidyRow({ row: leftover({ blockers: ["unpushedCommits"] }), evidence: { evidence: "pullRequest", reached: false } }).kind).toBe("tidy");
    expect(classifyTidyRow({ row: leftover({ blockers: ["unpushedCommits"] }), evidence: { evidence: null, reached: false } })).toEqual({ kind: "left", reason: "notMerged", detail: null });
    expect(classifyTidyRow({ row: leftover({ blockers: ["unpushedCommits", "checksUnavailable"] }) })).toEqual({ kind: "left", reason: "checkFailed", detail: "checksUnavailable" });
    expect(classifyTidyRow({ row: workspace({ blockers: ["unpushedCommits"] }), evidence: { evidence: "pullRequest", reached: false } }))
      .toEqual({ kind: "left", reason: "notMerged", detail: "unpushedCommits" });
  });

  test("archived workspaces, the default workspace and external worktrees are not tidy's business", () => {
    const evidence = { evidence: "ancestry", reached: true } as const;
    expect(classifyTidyRow({ row: workspace({ archived: true }), evidence })).toEqual({ kind: "skip" });
    expect(classifyTidyRow({ row: workspace({ blockers: ["defaultWorkspace", "currentWorkspace"] }), evidence })).toEqual({ kind: "skip" });
    expect(classifyTidyRow({ row: workspace(), linked: true, evidence })).toEqual({ kind: "skip" });
  });

  test("a detached checkout has no branch to prove", () => {
    expect(classifyTidyRow({ row: workspace({ branch: "HEAD" }), evidence: { evidence: "content", reached: false } })).toEqual({ kind: "left", reason: "noWorkOfItsOwn", detail: null });
    expect(classifyTidyRow({ row: workspace({ branch: "HEAD", blockers: ["unreachableCommits"] }) })).toEqual({ kind: "left", reason: "notMerged", detail: "unreachableCommits" });
  });

  test("one reason per row, by what the user has to do first; an unknown code is a failed check", () => {
    expect(tidyLeftReason(["changedFiles", "runningTurn"])).toBe("inUse");
    expect(tidyLeftReason(["unpushedCommits", "attention"])).toBe("needsYou");
    expect(tidyLeftReason(["unpushedCommits", "changedFiles"])).toBe("uncommittedChanges");
    expect(tidyLeftReason(["hiddenChanges"])).toBe("uncommittedChanges");
    expect(tidyLeftReason(["worktreeRemoveFailed"])).toBe("checkFailed");
    expect(tidyLeftReason(["somethingNew"])).toBe("checkFailed");
    expect(tidyLeftReason([])).toBe("checkFailed");
    expect(tidyReasonCodes("changedFiles, unpushedCommits,")).toEqual(["changedFiles", "unpushedCommits"]);
    expect(tidyReasonCodes(null)).toEqual([]);
    expect([...WORKSPACE_TIDY_LEFT_REASONS]).toEqual(["inUse", "needsYou", "uncommittedChanges", "notMerged", "noWorkOfItsOwn", "checkFailed"]);
  });
});

describe("a branch's own commits in its reflog", () => {
  const a = "a".repeat(40), b = "b".repeat(40), c = "c".repeat(40);
  const reflog = (...entries: Array<[string, string]>) => entries.map(([commit, action]) => `${commit}\t${action}`).join("\n");

  test("lists the commits an entry wrote, newest first and once each", () => {
    expect(reflogOwnCommits(reflog([c, "commit (amend): feat: work"], [b, "commit: feat: work"], [a, "branch: Created from main"]))).toEqual([c, b]);
    expect(reflogOwnCommits(reflog([b, "cherry-pick: fix"], [b, "commit: fix"], [a, "branch: Created from main"]))).toEqual([b]);
    expect(reflogOwnCommits(reflog([b, "merge main: Merge made by the 'ort' strategy."], [a, "branch: Created from main"]))).toEqual([b]);
    expect(reflogOwnCommits(reflog([c, "revert: Revert \"feat\""], [b, "am: patch\twith a tab"]))).toEqual([c, b]);
  });

  test("creating, fast-forwarding, resetting or rebasing a branch is not work of its own, nor is a missing reflog", () => {
    expect(reflogOwnCommits(reflog([a, "branch: Created from main"]))).toEqual([]);
    expect(reflogOwnCommits(reflog([b, "merge main: Fast-forward"], [a, "branch: Created from main"]))).toEqual([]);
    expect(reflogOwnCommits(reflog([c, "pull: Fast-forward"], [b, "reset: moving to origin/main"], [b, "branch: Reset to main"], [a, "branch: Created from HEAD"]))).toEqual([]);
    expect(reflogOwnCommits(reflog([b, "rebase (finish): refs/heads/feat onto 1234567"], [a, "branch: Created from main"]))).toEqual([]);
    expect(reflogOwnCommits("")).toEqual([]);
    // A line without a commit id is not an entry.
    expect(reflogOwnCommits("commit: feat: work")).toEqual([]);
    expect(reflogOwnCommits("abc\tcommit: feat: work")).toEqual([]);
  });

  test("the branch's latest work: its last commit, or the result of a rebase after it", () => {
    expect(reflogLatestWork(reflog([b, "commit: feat: work"], [a, "branch: Created from main"]))).toEqual({ commit: b, own: true });
    // Reset away: the latest work is still the commit that was made, which the branch no longer has.
    expect(reflogLatestWork(reflog([a, "reset: moving to main"], [c, "commit: more"], [b, "commit: feat: work"]))).toEqual({ commit: c, own: true });
    // Rebased: the latest work is what the rebase left the branch on.
    expect(reflogLatestWork(reflog([c, "rebase (finish): refs/heads/feat onto 1234567"], [b, "commit: feat: work"]))).toEqual({ commit: c, own: true });
    expect(reflogLatestWork(reflog([c, "pull --rebase origin main (finish): refs/heads/feat onto 1234567"], [b, "commit: feat: work"]))).toEqual({ commit: c, own: true });
    // Rebased, then reset away: still the rebased commit, not the one it replaced.
    expect(reflogLatestWork(reflog([a, "reset: moving to HEAD~1"], [c, "rebase (finish): refs/heads/feat onto 1234567"], [b, "commit: feat: work"]))).toEqual({ commit: c, own: true });
    expect(reflogLatestWork(reflog([c, "commit: later"], [b, "rebase (finish): refs/heads/feat onto 1234567"]))).toEqual({ commit: c, own: true });
    // A branch that was only rebased has a latest state but no commit of its own.
    expect(reflogLatestWork(reflog([b, "rebase (finish): refs/heads/feat onto 1234567"], [a, "branch: Created from main"]))).toEqual({ commit: b, own: false });
    expect(reflogLatestWork(reflog([a, "branch: Created from main"]))).toBeNull();
    expect(reflogLatestWork("")).toBeNull();
  });
});

describe("the batched merged pull request read", () => {
  const head = "a".repeat(40);
  test("keeps entries that name a branch, a full head commit and the branch they merged into", () => {
    expect(parseMergedPullRequests(JSON.stringify([{ headRefName: "feat/a", headRefOid: head, baseRefName: "main", number: 7 }, { headRefName: "feat/b", headRefOid: "abc", baseRefName: "main", number: 8 },
      { headRefName: "", headRefOid: head, baseRefName: "main", number: 9 }, { headRefOid: head, baseRefName: "main", number: 10 },
      // Without the branch it merged into, a pull request cannot prove the work reached the default branch.
      { headRefName: "feat/c", headRefOid: head, number: 11 }, null]))).toEqual([{ headRefName: "feat/a", headRefOid: head, baseRefName: "main", number: 7 }]);
    expect(parseMergedPullRequests("not json")).toBeNull();
    expect(parseMergedPullRequests("{}")).toBeNull();
  });

  test("asks GitHub once for the merged list, and is absent when gh is missing, signed out or fails", async () => {
    const calls: string[][] = [];
    const runner = (auth: boolean, list: { ok: boolean; stdout: string }) => (async (args: { command: string; commandArgs: string[] }) => {
      calls.push([args.command, ...args.commandArgs]);
      return args.commandArgs[0] === "auth" ? { ok: auth, code: auth ? 0 : 1, stdout: "", stderr: "" } : { ...list, code: list.ok ? 0 : 1, stderr: "" };
    }) as never;
    expect(await readMergedPullRequests("/tmp/tidy-batch-ok", 120, runner(true, { ok: true, stdout: JSON.stringify([{ headRefName: "feat/a", headRefOid: head, baseRefName: "main", number: 7 }]) })))
      .toEqual([{ headRefName: "feat/a", headRefOid: head, baseRefName: "main", number: 7 }]);
    expect(calls.at(-1)).toEqual(["gh", "pr", "list", "--state", "merged", "--json", "headRefName,headRefOid,baseRefName,number", "--limit", "120"]);
    expect(await readMergedPullRequests("/tmp/tidy-batch-signed-out", 100, runner(false, { ok: true, stdout: "[]" }))).toBeNull();
    expect(await readMergedPullRequests("/tmp/tidy-batch-failed", 100, runner(true, { ok: false, stdout: "" }))).toBeNull();
  });
});

describe("the tidy run", () => {
  const REPO = "/tmp/tidy-unit-project";
  const row = (patch: Partial<WorkspaceCleanupRow>): WorkspaceCleanupRow => ({ id: "w1", repositoryPath: REPO, repositoryName: "project", name: "Work", path: "", branch: "feat/work",
    archived: false, branchOnly: false, readOnly: false, archivedAt: null, lastActive: null, blockers: [], reasons: [], bytes: null, branchDeletable: false, ...patch });
  const branchRow = (name: string) => row({ id: `branch:${name}`, name, branch: name, branchOnly: true });
  /** Fake Git: every branch has a tip, none is reached by the default branch. */
  function setup(rows: WorkspaceCleanupRow[], patch: Partial<WorkspaceTidyPorts> = {}) {
    const acts: Array<{ args: WorkspaceCleanupActArgs; automatic: boolean }> = [];
    /** The row as the action reads it again. */
    const current = (id: string) => rows.find((item) => item.id === id)!;
    const prReads: string[] = [];
    const batchLimits: number[] = [];
    let automatic: string[] = [];
    let settingReadable = true;
    const ports: WorkspaceTidyPorts = {
      store: () => ({ loadRepositoryRegistry: () => [{ repositoryPath: REPO, defaultBranch: "main" }] }),
      git: async (_cwd, args) => args[0] === "rev-parse" ? { ok: true, stdout: `${"b".repeat(40)}\n` } : args[0] === "for-each-ref" ? { ok: true, stdout: "\n" } : { ok: false, stdout: "" },
      rows: async () => rows,
      act: async (args, isAutomatic, guard) => {
        acts.push({ args, automatic: isAutomatic });
        const refused = await guard(current(args.workspaceId));
        return { ok: refused === null, workspaceId: args.workspaceId, action: args.action, reason: refused };
      },
      held: () => null,
      mergedPullRequest: async (_repo, branch) => { prReads.push(branch); return null; },
      mergedByContent: async () => true,
      mergedPullRequests: async (_repo, limit) => { batchLimits.push(limit); return []; },
      rememberMergedPullRequest: () => {},
      archiveFilesUnsafe: async () => null,
      archiveKeepsCopies: async () => false,
      recentlyFailed: () => false,
      automatic: { read: () => { if (!settingReadable) throw new Error("cleanupStateUnavailable"); return automatic; }, write: (paths) => { automatic = paths; } },
      ...patch,
    };
    return { tidy: createWorkspaceTidy(ports), acts, prReads, batchLimits, current, breakSetting: () => { settingReadable = false; } };
  }

  test("a dry run plans the same report and calls no action", async () => {
    const rows = [row({}), row({ id: "w2", name: "Busy", blockers: ["runningTurn"] }), branchRow("old")];
    const dry = setup(rows);
    const report = await dry.tidy.tidy({ repositoryPath: REPO, dryRun: true });
    expect(dry.acts).toEqual([]);
    const real = setup(rows);
    expect(await real.tidy.tidy({ repositoryPath: REPO })).toEqual(report);
    expect(real.acts.map((act) => act.args)).toEqual([
      { action: "archive", workspaceId: "w1", repositoryPath: REPO, deleteBranch: true },
      { action: "deleteBranch", workspaceId: "branch:old", repositoryPath: REPO },
    ]);
    expect(real.acts.every((act) => !act.automatic)).toBe(true);
    expect(WorkspaceTidyReportSchema.parse(report)).toEqual({ repositoryPath: REPO,
      archived: [{ workspaceId: "w1", name: "Work", branch: "feat/work", evidence: "content" }],
      deletedBranches: [{ branch: "old", evidence: "content" }],
      left: [{ id: "w2", name: "Busy", branch: "feat/work", branchOnly: false, reason: "inUse", detail: "runningTurn" }] });
  });

  test("one failing action is reported under its reason and the rest still run", async () => {
    const { tidy, acts } = setup([row({}), row({ id: "w2", name: "Second" }), row({ id: "w3", name: "Third" })], {
      act: async (args) => {
        acts.push({ args, automatic: false });
        if (args.workspaceId === "w1") throw new Error("worktreeRemoveFailed");
        if (args.workspaceId === "w2") return { ok: false, workspaceId: "w2", action: "archive", reason: "hiddenChanges" };
        return { ok: true, workspaceId: args.workspaceId, action: "archive", reason: null };
      },
    });
    const report = await tidy.tidy({ repositoryPath: REPO });
    expect(acts.map((act) => act.args.workspaceId)).toEqual(["w1", "w2", "w3"]);
    expect(report.archived.map((item) => item.workspaceId)).toEqual(["w3"]);
    expect(report.left.map((item) => [item.id, item.reason, item.detail])).toEqual([["w1", "checkFailed", "worktreeRemoveFailed"], ["w2", "uncommittedChanges", "hiddenChanges"]]);
  });

  test("files an unattended archive would lose keep a finished workspace, in a dry run too", async () => {
    const { tidy, acts } = setup([row({ path: "/tmp/tidy-unit-project/w1" })], { archiveFilesUnsafe: async () => "hiddenChanges" });
    expect((await tidy.tidy({ repositoryPath: REPO, dryRun: true })).left).toEqual([{ id: "w1", name: "Work", branch: "feat/work", branchOnly: false, reason: "uncommittedChanges", detail: "hiddenChanges" }]);
    expect((await tidy.tidy({ repositoryPath: REPO })).archived).toEqual([]);
    expect(acts).toEqual([]);
  });

  test("the action's guard refuses a row that lost its evidence or became held", async () => {
    let merged = true;
    let held: string | null = null;
    const { tidy } = setup([row({})], { mergedByContent: async () => merged, held: () => held,
      act: async (args, _automatic, guard) => {
        // The plan saw evidence; by the time the action runs it is gone.
        merged = false;
        const refused = await guard(row({}));
        return { ok: refused === null, workspaceId: args.workspaceId, action: args.action, reason: refused };
      } });
    expect((await tidy.tidy({ repositoryPath: REPO })).left.map((item) => [item.reason, item.detail])).toEqual([["notMerged", "notMerged"]]);
    merged = true;
    const second = setup([row({})], { held: () => held, act: async (args, _automatic, guard) => { held = "subagentActive"; const refused = await guard(row({})); return { ok: refused === null, workspaceId: args.workspaceId, action: args.action, reason: refused }; } });
    expect((await second.tidy.tidy({ repositoryPath: REPO })).left.map((item) => [item.reason, item.detail])).toEqual([["inUse", "subagentActive"]]);
  });

  test("a branch the default branch reaches is finished only when the last commit made on it is in the default branch", async () => {
    const tip = "b".repeat(40), kept = "c".repeat(40), discarded = "d".repeat(40);
    const reached = (reflog: string, contained: string[]) => setup([row({})], {
      mergedByContent: async () => { throw new Error("content is not read for a reached branch"); },
      git: async (_cwd, args) => args[0] === "rev-parse" ? { ok: true, stdout: `${tip}\n` } : args[0] === "for-each-ref" ? { ok: true, stdout: "\n" }
        : args[0] === "reflog" ? { ok: true, stdout: reflog }
        : args[0] === "merge-base" ? { ok: args[2] === tip || contained.includes(args[2]!), stdout: "" } : { ok: false, stdout: "" },
    });
    const outcome = async (reflog: string, contained: string[]) => {
      const report = await reached(reflog, contained).tidy.tidy({ repositoryPath: REPO, dryRun: true });
      return report.archived[0]?.evidence ?? report.left[0]?.reason;
    };
    expect(await outcome(`${kept}\tcommit: feat: work\n${tip}\tbranch: Created from main`, [kept])).toBe("ancestry");
    // Committed, then reset back onto the default branch: the commit was discarded, not shipped.
    expect(await outcome(`${tip}\treset: moving to main\n${discarded}\tcommit: feat: work\n${tip}\tbranch: Created from main`, [])).toBe("notMerged");
    expect(await outcome(`${tip}\tmerge main: Fast-forward\n${tip}\tbranch: Created from main`, [kept])).toBe("noWorkOfItsOwn");
    expect(await outcome("", [kept])).toBe("noWorkOfItsOwn");
    // An older commit shipped, a later one was made and reset away: the latest work is not in the default branch.
    expect(await outcome(`${tip}\treset: moving to main\n${discarded}\tcommit: feat: more\n${kept}\tcommit: feat: work\n${tip}\tbranch: Created from main`, [kept])).toBe("notMerged");
  });

  test("a commit that was reset away is not covered by the merged pull request of the commits before it", async () => {
    const tip = "b".repeat(40), dropped = "d".repeat(40), base = "a".repeat(40);
    // The pull request merged `tip`; then one more commit was made locally and reset away.
    const reflog = `${tip}\treset: moving to HEAD~1\n${dropped}\tcommit: feat: one more\n${tip}\tcommit: feat: work`;
    const run = async (reached: boolean, log: string) => {
      const report = await setup([row({})], {
        mergedPullRequest: async () => ({ base: "main", head: tip }), mergedByContent: async () => true,
        git: async (_cwd, args) => args[0] === "rev-parse" ? { ok: true, stdout: `${args.some((arg) => arg.includes("main")) ? base : tip}\n` } : args[0] === "for-each-ref" ? { ok: true, stdout: "\n" }
          : args[0] === "reflog" ? { ok: true, stdout: log }
          // The default branch contains the tip only when `reached`; `dropped` is on no branch.
          : args[0] === "merge-base" ? { ok: args[2] === tip && (args[3] === tip || (reached && args[3] === base)), stdout: "" } : { ok: false, stdout: "" },
      }).tidy.tidy({ repositoryPath: REPO, dryRun: true });
      return report.archived[0]?.evidence ?? `${report.left[0]?.reason}:${report.left[0]?.detail}`;
    };
    expect(await run(true, reflog)).toBe("notMerged:discardedCommits");
    expect(await run(false, reflog)).toBe("notMerged:discardedCommits");
    // Without the dropped commit the same pull request proves the branch.
    expect(await run(true, `${tip}\tcommit: feat: work`)).toBe("ancestry");
    expect(await run(false, `${tip}\tcommit: feat: work`)).toBe("pullRequest");
    // A rebase rewrote the commit instead of dropping it: the branch is on the result.
    const rebased = `${tip}\trebase (finish): refs/heads/feat/work onto 1234567\n${dropped}\tcommit: feat: work`;
    expect(await run(true, rebased)).toBe("ancestry");
    expect(await run(false, rebased)).toBe("pullRequest");
    // Rebased and then reset away: the rebased commit is the work that was dropped.
    const rebasedThenReset = `${tip}\treset: moving to HEAD~1\n${"c".repeat(40)}\trebase (finish): refs/heads/feat/work onto 1234567\n${dropped}\tcommit: feat: one more\n${tip}\tcommit: feat: work`;
    expect(await run(true, rebasedThenReset)).toBe("notMerged:discardedCommits");
    expect(await run(false, rebasedThenReset)).toBe("notMerged:discardedCommits");
    // A branch that was only rebased onto the default branch has no work of its own.
    expect(await setup([row({})], { git: async (_cwd, args) => args[0] === "rev-parse" ? { ok: true, stdout: `${tip}\n` } : args[0] === "for-each-ref" ? { ok: true, stdout: "\n" }
      : args[0] === "reflog" ? { ok: true, stdout: `${tip}\trebase (finish): refs/heads/feat/work onto 1234567\n${tip}\tbranch: Created from main` }
      : args[0] === "merge-base" ? { ok: true, stdout: "" } : { ok: false, stdout: "" } }).tidy.tidy({ repositoryPath: REPO, dryRun: true }).then((report) => report.left[0]?.reason)).toBe("noWorkOfItsOwn");
  });

  test("the action's check reads the reflog again for a row its pull request proved, without asking GitHub again", async () => {
    const tip = "b".repeat(40), dropped = "d".repeat(40), base = "a".repeat(40);
    let log = `${tip}\tcommit: feat: work`;
    let reads = 0;
    const { tidy } = setup([row({})], {
      mergedPullRequest: async () => { reads += 1; return { base: "main", head: tip }; }, mergedByContent: async () => false,
      git: async (_cwd, args) => args[0] === "rev-parse" ? { ok: true, stdout: `${args.some((arg) => arg.includes("main")) ? base : tip}\n` } : args[0] === "for-each-ref" ? { ok: true, stdout: "\n" }
        : args[0] === "reflog" ? { ok: true, stdout: log } : args[0] === "merge-base" ? { ok: args[2] === tip && args[3] === tip, stdout: "" } : { ok: false, stdout: "" },
      act: async (args, _automatic, guard) => {
        // After the plan one more commit was made and reset away: the tip is where it was.
        log = `${tip}\treset: moving to HEAD~1\n${dropped}\tcommit: feat: one more\n${log}`;
        const refused = await guard(row({}));
        return { ok: refused === null, workspaceId: args.workspaceId, action: args.action, reason: refused };
      } });
    const report = await tidy.tidy({ repositoryPath: REPO });
    expect(report.left.map((item) => [item.reason, item.detail])).toEqual([["notMerged", "discardedCommits"]]);
    expect(reads).toBe(1);
  });

  test("a workspace whose ignored files the archive copies keeps its branch", async () => {
    const { tidy, acts } = setup([row({ path: "/tmp/tidy-unit-project/w1" }), row({ id: "w2", name: "Second" })], { archiveKeepsCopies: async (path) => path !== "" });
    const report = await tidy.tidy({ repositoryPath: REPO });
    // Restoring the workspace needs the branch to bring the copies back.
    expect(acts.map((act) => act.args)).toEqual([
      { action: "archive", workspaceId: "w1", repositoryPath: REPO },
      { action: "archive", workspaceId: "w2", repositoryPath: REPO, deleteBranch: true },
    ]);
    expect(WorkspaceTidyReportSchema.parse(report).archived).toEqual([
      { workspaceId: "w1", name: "Work", branch: "feat/work", evidence: "content", filesKept: true },
      { workspaceId: "w2", name: "Second", branch: "feat/work", evidence: "content" },
    ]);
  });

  test("a pull request counts only when it merged into the default branch", async () => {
    const tip = "b".repeat(40);
    const outcome = async (base: string) => {
      const report = await setup([row({})], { mergedByContent: async () => false, mergedPullRequest: async () => ({ base, head: tip }) }).tidy.tidy({ repositoryPath: REPO, dryRun: true });
      return report.archived[0]?.evidence ?? report.left[0]?.reason;
    };
    expect(await outcome("main")).toBe("pullRequest");
    // A stacked pull request merged into its parent branch: the work is not in the default branch yet.
    expect(await outcome("feat/parent")).toBe("notMerged");
    expect(await outcome("")).toBe("notMerged");
    const batch = async (baseRefName: string) => {
      const rows = Array.from({ length: TIDY_PULL_REQUEST_BATCH_MIN }, (_, index) => branchRow(`old-${index}`));
      const report = await setup(rows, { mergedByContent: async () => false,
        mergedPullRequests: async () => [{ headRefName: "old-0", headRefOid: tip, baseRefName, number: 1 }] }).tidy.tidy({ repositoryPath: REPO, dryRun: true });
      return report.deletedBranches.map((item) => item.branch);
    };
    expect(await batch("main")).toEqual(["old-0"]);
    expect(await batch("release")).toEqual([]);
    // The same head merged into a release branch and into the default branch: the first entry does not hide the second.
    const both = await setup(Array.from({ length: TIDY_PULL_REQUEST_BATCH_MIN }, (_, index) => branchRow(`old-${index}`)), { mergedByContent: async () => false,
      mergedPullRequests: async () => [{ headRefName: "old-0", headRefOid: tip, baseRefName: "release", number: 1 }, { headRefName: "old-0", headRefOid: tip, baseRefName: "main", number: 2 }] })
      .tidy.tidy({ repositoryPath: REPO, dryRun: true });
    expect(both.deletedBranches.map((item) => item.branch)).toEqual(["old-0"]);
  });

  test("a branch the default branch reaches is not proven by an older pull request it is merely behind", async () => {
    const tip = "b".repeat(40), olderHead = "e".repeat(40);
    // A new branch that reuses the name of a merged one: every commit of the default branch is behind that head.
    const reached = (head: string) => setup([row({})], {
      mergedPullRequest: async () => ({ base: "main", head }),
      mergedByContent: async () => { throw new Error("content is not read for a reached branch"); },
      git: async (_cwd, args) => args[0] === "rev-parse" ? { ok: true, stdout: `${tip}\n` } : args[0] === "for-each-ref" ? { ok: true, stdout: "\n" }
        : args[0] === "reflog" ? { ok: true, stdout: `${tip}\tbranch: Created from main` } : args[0] === "merge-base" ? { ok: args[2] === tip, stdout: "" } : { ok: false, stdout: "" },
    }).tidy.tidy({ repositoryPath: REPO, dryRun: true });
    expect((await reached(olderHead)).left.map((item) => item.reason)).toEqual(["noWorkOfItsOwn"]);
    // The pull request merged this very commit, for example by a fast-forward of a branch fetched from elsewhere.
    expect((await reached(tip)).archived.map((item) => item.evidence)).toEqual(["pullRequest"]);
  });

  test("the guard refuses a workspace that was moved to another branch after the plan", async () => {
    const { tidy } = setup([row({})], {
      act: async (args, _automatic, guard) => {
        // "Continue here" put the workspace on a new branch; the evidence was read for the old one.
        const refused = await guard(row({ branch: "feat/next" }));
        return { ok: refused === null, workspaceId: args.workspaceId, action: args.action, reason: refused };
      } });
    expect((await tidy.tidy({ repositoryPath: REPO })).left.map((item) => [item.reason, item.detail])).toEqual([["checkFailed", "ownershipChanged"]]);
  });

  test("the guard reads again what an archive would lose", async () => {
    let unsafe: string | null = null;
    const { tidy } = setup([row({ path: "/tmp/tidy-unit-project/w1" })], { archiveFilesUnsafe: async () => unsafe,
      act: async (args, _automatic, guard) => {
        // A large ignored secret file appeared after the plan.
        unsafe = "ignoredFilesNotSaved";
        const refused = await guard(row({ path: "/tmp/tidy-unit-project/w1" }));
        return { ok: refused === null, workspaceId: args.workspaceId, action: args.action, reason: refused };
      } });
    expect((await tidy.tidy({ repositoryPath: REPO })).left.map((item) => [item.reason, item.detail])).toEqual([["uncommittedChanges", "ignoredFilesNotSaved"]]);
  });

  test("a leftover branch that a worktree has checked out is left as in use", async () => {
    const { tidy, acts } = setup([branchRow("old"), branchRow("held")], {
      git: async (_cwd, args) => args[0] === "rev-parse" ? { ok: true, stdout: `${"b".repeat(40)}\n` }
        : args[0] === "for-each-ref" ? { ok: true, stdout: args.some((arg) => arg.includes("worktreepath")) ? "old\t\nheld\t/tmp/elsewhere\n" : "\n" } : { ok: false, stdout: "" } });
    const report = await tidy.tidy({ repositoryPath: REPO });
    expect(report.deletedBranches.map((item) => item.branch)).toEqual(["old"]);
    expect(report.left.map((item) => [item.id, item.reason, item.detail])).toEqual([["branch:held", "inUse", "branchCheckedOut"]]);
    expect(acts.map((act) => act.args.workspaceId)).toEqual(["branch:old"]);
  });

  test("an archive whose branch could not be deleted is reported as archived with the branch kept", async () => {
    const { tidy } = setup([row({})], { act: async (args) => ({ ok: false, workspaceId: args.workspaceId, action: "archive", reason: "branchDeleteFailed" }) });
    const report = await tidy.tidy({ repositoryPath: REPO });
    expect(WorkspaceTidyReportSchema.parse(report).archived).toEqual([{ workspaceId: "w1", name: "Work", branch: "feat/work", evidence: "content", branchKept: true }]);
    expect(report.left).toEqual([]);
  });

  test("a delegation that cannot be read keeps the workspace", async () => {
    const { tidy, acts } = setup([row({})], { held: () => { throw new Error("database is locked"); } });
    expect((await tidy.tidy({ repositoryPath: REPO })).left.map((item) => [item.reason, item.detail])).toEqual([["checkFailed", "checksUnavailable"]]);
    expect(acts).toEqual([]);
  });

  test("many leftover branches share one merged pull request read; a few, and every workspace, read their own", async () => {
    const many = setup([row({}), ...Array.from({ length: TIDY_PULL_REQUEST_BATCH_MIN }, (_, index) => branchRow(`old-${index}`))], { mergedByContent: async () => false });
    await many.tidy.tidy({ repositoryPath: REPO, dryRun: true });
    expect(many.batchLimits).toEqual([100]);
    expect(many.prReads).toEqual(["feat/work"]);
    const few = setup(Array.from({ length: TIDY_PULL_REQUEST_BATCH_MIN - 1 }, (_, index) => branchRow(`old-${index}`)), { mergedByContent: async () => false });
    await few.tidy.tidy({ repositoryPath: REPO, dryRun: true });
    expect(few.batchLimits).toEqual([]);
    expect(few.prReads.sort()).toEqual(["old-0", "old-1", "old-2"]);
    // The list grows with the branches and stops at 500.
    const huge = setup(Array.from({ length: 300 }, (_, index) => branchRow(`old-${index}`)), { mergedByContent: async () => false });
    await huge.tidy.tidy({ repositoryPath: REPO, dryRun: true });
    expect(huge.batchLimits).toEqual([500]);
  });

  test("automatic tidy skips a row that failed within the day and is recorded as automatic", async () => {
    const { tidy, acts } = setup([row({}), row({ id: "w2", name: "Second" })], { recentlyFailed: (_repo, id) => id === "w1" });
    expect(await tidy.runAutomatic()).toEqual([]);
    expect(tidy.automaticTidy({ repositoryPath: REPO, enabled: true })).toEqual({ repositories: [REPO] });
    const [report] = await tidy.runAutomatic();
    expect(report!.archived.map((item) => item.workspaceId)).toEqual(["w2"]);
    expect(report!.left.map((item) => [item.id, item.reason, item.detail])).toEqual([["w1", "checkFailed", "automaticRetryLater"]]);
    expect(acts.map((act) => [act.args.workspaceId, act.automatic])).toEqual([["w2", true]]);
    expect(tidy.automaticTidy({ repositoryPath: REPO, enabled: false })).toEqual({ repositories: [] });
    expect(() => tidy.automaticTidy({ repositoryPath: "/tmp/tidy-unit-unregistered", enabled: true })).toThrow("repositoryNotRegistered");
  });

  test("turning automatic tidying off stops a sweep that is already under way", async () => {
    // Off while the first row is being archived: the rows after it are not acted on.
    const between = setup([row({}), row({ id: "w2", name: "Second" })], {
      act: async (args) => {
        between.acts.push({ args, automatic: true });
        between.tidy.automaticTidy({ repositoryPath: REPO, enabled: false });
        return { ok: true, workspaceId: args.workspaceId, action: args.action, reason: null };
      } });
    between.tidy.automaticTidy({ repositoryPath: REPO, enabled: true });
    const [swept] = await between.tidy.runAutomatic();
    expect(between.acts.map((act) => act.args.workspaceId)).toEqual(["w1"]);
    expect(swept!.left.map((item) => [item.id, item.reason, item.detail])).toEqual([["w2", "checkFailed", "automaticTidyOff"]]);
    // Off while a row waits its turn in the action queue: the action's own check refuses it.
    const queued = setup([row({})], {
      act: async (args, _automatic, guard) => {
        queued.tidy.automaticTidy({ repositoryPath: REPO, enabled: false });
        const refused = await guard(row({}));
        return { ok: refused === null, workspaceId: args.workspaceId, action: args.action, reason: refused };
      } });
    queued.tidy.automaticTidy({ repositoryPath: REPO, enabled: true });
    const [refusedSweep] = await queued.tidy.runAutomatic();
    expect(refusedSweep!.archived).toEqual([]);
    expect(refusedSweep!.left.map((item) => item.detail)).toEqual(["automaticTidyOff"]);
    // Off while the action's own checks wait on files and Git: read once more after them.
    let checking = false;
    const during = setup([row({ path: "/tmp/tidy-unit-project/w1" })], {
      archiveFilesUnsafe: async () => { if (checking) during.tidy.automaticTidy({ repositoryPath: REPO, enabled: false }); return null; },
      act: async (args, _automatic, guard) => {
        checking = true;
        const refused = await guard(row({ path: "/tmp/tidy-unit-project/w1" }));
        return { ok: refused === null, workspaceId: args.workspaceId, action: args.action, reason: refused };
      } });
    during.tidy.automaticTidy({ repositoryPath: REPO, enabled: true });
    const [duringSweep] = await during.tidy.runAutomatic();
    expect(duringSweep!.archived).toEqual([]);
    expect(duringSweep!.left.map((item) => item.detail)).toEqual(["automaticTidyOff"]);
    // A setting that cannot be read is off: nothing runs on an opt-in read earlier.
    const unreadable = setup([row({})]);
    unreadable.tidy.automaticTidy({ repositoryPath: REPO, enabled: true });
    unreadable.breakSetting();
    expect(await unreadable.tidy.runAutomatic()).toEqual([]);
    expect(unreadable.acts).toEqual([]);
    // A tidy the user asked for does not depend on the automatic setting.
    const manual = setup([row({})]);
    expect((await manual.tidy.tidy({ repositoryPath: REPO })).archived.map((item) => item.workspaceId)).toEqual(["w1"]);
  });

  test("an unregistered project is refused before anything is read", async () => {
    const { tidy } = setup([row({})]);
    await expect(tidy.tidy({ repositoryPath: "/tmp/tidy-unit-unregistered" })).rejects.toThrow("repositoryNotRegistered");
  });
});

describe("the cleanup state", () => {
  test("keeps the automatic tidy opt-in and stays readable without it", () => {
    const base = { policy: { merged: { enabled: false, value: 1 }, inactive: { enabled: false, value: 30 }, archived: { enabled: false, value: 30 }, maximum: { enabled: false, value: 10 } }, recent: [], lastRun: 0 };
    expect(WorkspaceCleanupStateSchema.parse(base).automaticTidy).toBeUndefined();
    expect(WorkspaceCleanupStateSchema.parse({ ...base, automaticTidy: ["/tmp/project"] }).automaticTidy).toEqual(["/tmp/project"]);
  });
});

describe("the tidy toast", () => {
  const report = (patch: Partial<WorkspaceTidyReport>): WorkspaceTidyReport => ({ repositoryPath: "/tmp/project", archived: [], deletedBranches: [], left: [], ...patch });
  const left = (id: string, reason: WorkspaceTidyReport["left"][number]["reason"]) => ({ id, name: id, branch: id, branchOnly: false, reason, detail: null });

  test("counts what was archived, deleted and left, and groups what was left by reason", async () => {
    const previous = i18n.language;
    try {
      await i18n.changeLanguage("en");
      const summary = describeWorkspaceTidyReport(report({
        archived: [{ workspaceId: "a", name: "a", branch: "a", evidence: "pullRequest" }, { workspaceId: "b", name: "b", branch: "b", evidence: "content" }],
        deletedBranches: [{ branch: "c", evidence: "ancestry" }],
        left: [left("d", "notMerged"), left("e", "inUse"), left("f", "inUse"), left("g", "noWorkOfItsOwn")],
      }));
      expect(summary).toEqual({ tidied: true, left: 4, title: "Workspaces archived: 2 · Branches deleted: 1 · Left: 4", description: "In use: 2 · Not merged: 1 · No commits of its own: 1" });
      expect(describeWorkspaceTidyReport(report({ left: [left("d", "uncommittedChanges")] })))
        .toEqual({ tidied: false, left: 1, title: "Nothing is finished yet. Nothing was changed.", description: "Uncommitted changes: 1" });
      expect(describeWorkspaceTidyReport(report({}))).toEqual({ tidied: false, left: 0, title: "Nothing is finished yet. Nothing was changed." });
      // An archived workspace whose branch Git would not delete is said so.
      expect(describeWorkspaceTidyReport(report({ archived: [{ workspaceId: "a", name: "a", branch: "a", evidence: "content", branchKept: true }] })))
        .toEqual({ tidied: true, left: 0, title: "Workspaces archived: 1 · Branches deleted: 0 · Left: 0", description: "Branches that could not be deleted: 1" });
      expect(describeWorkspaceTidyReport(report({ archived: [{ workspaceId: "a", name: "a", branch: "a", evidence: "content", filesKept: true }] })).description)
        .toBe("Branches kept to restore copied local files: 1");
      await i18n.changeLanguage("ko");
      expect(describeWorkspaceTidyReport(report({ archived: [{ workspaceId: "a", name: "a", branch: "a", evidence: "content" }], left: [left("d", "needsYou")] })))
        .toEqual({ tidied: true, left: 1, title: "보관한 워크스페이스 1개 · 삭제한 브랜치 0개 · 남겨 둔 항목 1개", description: "확인 대기 1개" });
    } finally { await i18n.changeLanguage(previous); }
  });
});
