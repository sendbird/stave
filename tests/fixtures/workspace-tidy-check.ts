import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteStore } from "../../electron/persistence/sqlite-store";
import { createWorkspaceCleanupRuntime } from "../../electron/host-service/workspace-cleanup-runtime";
import { archiveSensitiveFilesPath } from "../../electron/host-service/workspace-archive-sensitive-files";
import { workspaceExecutionGate } from "../../electron/shared/workspace-execution-gate";
import { buildDelegatedTaskRunId, buildDelegatedTaskStepId } from "../../src/lib/runs/delegated-task";
import { createPendingRun, createPendingRunStep, RUN_LEDGER_SCHEMA_VERSION } from "../../src/lib/runs/run-domain";
import type { WorkspaceTidyReport } from "../../src/lib/workspace-cleanup-contract";

/**
 * Tidy finished workspaces with real Git and SQLite; only GitHub is faked.
 * `main` is a manual tidy of one project (every kind of row, a dry run first);
 * `automatic` is the opted-in schedule on another project with GitHub unavailable.
 */
async function main() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "workspace-tidy-")));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com" };
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const store = new SqliteStore({ dbPath: join(root, "state.sqlite"), runMaintenance: false });
  const NOW = "2026-11-25T00:00:00.000Z";
  const ids = ["pr-merged", "squashed", "merged", "never", "abandoned", "unmerged", "open-pr", "dirty", "hidden", "running", "current", "parent", "held-child", "stacked", "reused", "secrets", "big-notes", "big-folder", "dropped", "rebased-dropped", "notes", "many-notes"];
  const otherIds = ["o-ok", "o-fail", "o-also", "o-pr"];
  try {
    const commitFile = (cwd: string, name: string, content: string, message: string) => {
      writeFileSync(join(cwd, name), content);
      git(cwd, "add", name);
      git(cwd, "commit", "-m", message);
    };
    const squashInto = (repository: string, branch: string) => {
      git(repository, "merge", "--squash", branch);
      git(repository, "commit", "-m", `squash ${branch}`);
    };
    const createRepository = (name: string) => {
      const path = join(root, name);
      git(root, "init", "-b", "main", path);
      writeFileSync(join(path, ".gitignore"), ".env\n*.local.md\ndist/\nideas/\n");
      git(path, "add", ".gitignore");
      commitFile(path, "shared.txt", "one\n", "test: initial");
      return path;
    };
    const tip = (repository: string, branch: string) => git(repository, "rev-parse", `refs/heads/${branch}`);
    const branchExists = (repository: string, branch: string) => git(repository, "for-each-ref", "--format=%(refname:short)", `refs/heads/${branch}`) === branch;

    // The project a person tidies: a remote, thirteen workspaces and six leftover branches.
    const repo = createRepository("repository");
    const remote = join(root, "remote.git");
    git(root, "init", "--bare", remote);
    git(repo, "remote", "add", "origin", remote);
    git(repo, "push", "-u", "origin", "main");
    const paths = Object.fromEntries(ids.map(id => [id, join(root, "workspaces", id)]));
    for (const id of ids) git(repo, "worktree", "add", "-b", id, paths[id]!, "main");
    for (const id of ids) if (id !== "never" && id !== "reused") commitFile(paths[id]!, `${id}.txt`, id, `feat: ${id}`);
    for (const id of ["squashed", "dirty", "hidden", "running", "current", "held-child", "secrets", "big-notes", "big-folder", "notes", "many-notes"]) squashInto(repo, id);
    git(repo, "merge", "--no-ff", "-m", "merge merged", "merged");

    // Finished leftover branches. Tidy deletes no branch, so every one of them has to stay.
    const leftovers = ["left-squashed", "left-merged", "left-unmerged"];
    for (const name of leftovers) {
      git(repo, "checkout", "-q", "-b", name, "main");
      commitFile(repo, `${name}.txt`, name, `feat: ${name}`);
      git(repo, "push", "-q", "-u", "origin", name);
      git(repo, "checkout", "-q", "main");
    }
    squashInto(repo, "left-squashed");
    git(repo, "merge", "--no-ff", "-m", "merge left-merged", "left-merged");
    for (const name of leftovers) git(repo, "push", "-q", "origin", "--delete", name);
    git(paths.never!, "merge", "-q", "--ff-only", "main");
    // Committed to, then reset onto the default branch: the commit was discarded, not shipped.
    git(paths.abandoned!, "reset", "-q", "--hard", "main");
    // A secret-like ignored file too large for the archive to keep a copy of.
    writeFileSync(join(paths.secrets!, ".env"), "x".repeat(1024 * 1024 + 1));
    assert.equal(git(paths.secrets!, "status", "--porcelain"), "");
    // Ignored files of one's own: a small note is copied with the archive, a note too large to copy keeps the workspace.
    writeFileSync(join(paths.notes!, "notes.local.md"), "my notes");
    // A folder named as build output goes with the checkout; an ignored folder of one's own is copied.
    mkdirSync(join(paths.notes!, "dist"));
    for (let index = 0; index < 30; index += 1) writeFileSync(join(paths.notes!, "dist", `chunk-${index}.js`), "built");
    mkdirSync(join(paths.notes!, "ideas"));
    writeFileSync(join(paths.notes!, "ideas", "idea.md"), "an idea");
    writeFileSync(join(paths["big-notes"]!, "notes.local.md"), "x".repeat(1024 * 1024 + 1));
    // An ignored folder of one's own with a small note and a file too large to copy. Its size does not
    // make it build output: the workspace stays, with both files.
    mkdirSync(join(paths["big-folder"]!, "ideas"));
    writeFileSync(join(paths["big-folder"]!, "ideas", "todo.md"), "do this");
    writeFileSync(join(paths["big-folder"]!, "ideas", "spec.pdf"), "x".repeat(1024 * 1024 + 1));
    // Twenty-one notes ignored one by one in a folder of their own: not a folder an ignore rule names.
    mkdirSync(join(paths["many-notes"]!, "journal"));
    for (let index = 0; index < 21; index += 1) writeFileSync(join(paths["many-notes"]!, "journal", `day-${index}.local.md`), `day ${index}`);
    for (const id of ["notes", "big-notes", "big-folder", "many-notes"]) assert.equal(git(paths[id]!, "status", "--porcelain"), "", id);
    // Its pull request merged the commit the branch is on. One more commit was made afterwards and reset away.
    const droppedHead = tip(repo, "dropped");
    commitFile(paths.dropped!, "dropped-more.txt", "more", "feat: dropped, one more");
    const droppedCommit = tip(repo, "dropped");
    git(paths.dropped!, "reset", "-q", "--hard", "HEAD~1");
    // The same, with the later commit rebased onto the default branch before it was reset away.
    const rebasedHead = tip(repo, "rebased-dropped");
    commitFile(paths["rebased-dropped"]!, "rebased-more.txt", "more", "feat: rebased, one more");
    git(paths["rebased-dropped"]!, "rebase", "-q", "main");
    const rebasedCommit = tip(repo, "rebased-dropped");
    git(paths["rebased-dropped"]!, "reset", "-q", "--hard", rebasedHead);
    writeFileSync(join(paths.dirty!, "notes.md"), "draft");
    // An edit Git hides from status: nobody confirms a tidy, so it must not be lost.
    git(paths.hidden!, "update-index", "--assume-unchanged", "hidden.txt");
    writeFileSync(join(paths.hidden!, "hidden.txt"), "edited while hidden");
    assert.equal(git(paths.hidden!, "status", "--porcelain"), "");

    // A second project for the automatic schedule: no remote, four finished-looking workspaces.
    const other = createRepository("other");
    const otherPaths = Object.fromEntries(otherIds.map(id => [id, join(root, "other-workspaces", id)]));
    for (const id of otherIds) {
      git(other, "worktree", "add", "-b", id, otherPaths[id]!, "main");
      commitFile(otherPaths[id]!, `${id}.txt`, id, `feat: ${id}`);
    }
    for (const id of ["o-ok", "o-fail", "o-also"]) squashInto(other, id);

    const registryEntry = (repositoryPath: string, repositoryName: string, workspaceIds: string[], pathById: Record<string, string>, activeWorkspaceId: string, baseId: string) => ({
      repositoryPath, repositoryName, lastOpenedAt: "2026-01-01", defaultBranch: "main",
      workspaces: [{ id: baseId, name: "Default", updatedAt: NOW }, ...workspaceIds.map(id => ({ id, name: id, updatedAt: NOW }))], activeWorkspaceId,
      workspacePathById: { [baseId]: repositoryPath, ...pathById }, workspaceBranchById: { [baseId]: "main", ...Object.fromEntries(workspaceIds.map(id => [id, id])) },
      workspaceDefaultById: { [baseId]: true, ...Object.fromEntries(workspaceIds.map(id => [id, false])) },
    });
    // `current` is the workspace the user has open.
    store.saveRepositoryRegistry({ repositories: [registryEntry(repo, "Repository", ids, paths, "current", "base"), registryEntry(other, "Other", otherIds, otherPaths, "o-base", "o-base")] });
    const task = (id: string, parentTaskId?: string) => ({ id, title: id, provider: "codex" as const, updatedAt: NOW, unread: false, ...(parentTaskId ? { parentTaskId } : {}) });
    const tasksById: Record<string, ReturnType<typeof task>[]> = { running: [task("running-task")], parent: [task("parent-task")], "held-child": [task("child-task", "parent-task")] };
    for (const id of [...ids, ...otherIds]) store.upsertWorkspace({ id, name: id, snapshot: { activeTaskId: tasksById[id]?.[0]?.id ?? null, tasks: tasksById[id] ?? [], messagesByTask: {} } });
    store.beginTurn({ id: "turn", workspaceId: "running", taskId: "running-task", providerId: "codex" });
    // A delegated child that finished with an answer its parent has not received: the delegation still holds it.
    const runId = buildDelegatedTaskRunId({ parentTaskId: "parent-task", delegationKey: "key" });
    const stepId = buildDelegatedTaskStepId(runId);
    store.claimRunStep({
      run: createPendingRun({ id: runId, kind: "delegated-task", origin: { kind: "task", id: "parent-task" }, ownership: { repositoryPath: repo, workspaceId: "held-child", taskId: "child-task" },
        policy: { maxAttempts: 3, timeoutMs: 86_400_000, maxTurns: 200, maxOutputBytes: 1_048_576, maxEvents: 4_096 },
        provenance: { createdBy: "delegated-task-coordinator", schemaVersion: RUN_LEDGER_SCHEMA_VERSION }, now: NOW }),
      step: createPendingRunStep({ id: stepId, runId, kind: "delegated-task-turn", target: { taskId: "child-task", workspaceId: "held-child", turnId: null, providerId: "codex" }, dependencyIds: [], inputHash: "a".repeat(64), now: NOW }),
      executionId: "exec-key", idempotencyKey: "key", now: NOW,
    });
    store.completeRunStep({ runId, stepId, executionId: "exec-key", idempotencyKey: "child:exec-key:completed", resultArtifactRef: "stave://workspace/held-child/task/child-task/turn/t1",
      detail: { code: "child-turn-completed", responseText: "Done." }, now: NOW });

    let githubAvailable = true;
    const prs = new Map<string, { state: "OPEN" | "MERGED" | "CLOSED"; headRefOid: string; baseRefName: string }>([
      ["pr-merged", { state: "MERGED", headRefOid: tip(repo, "pr-merged"), baseRefName: "main" }],
      ["open-pr", { state: "OPEN", headRefOid: tip(repo, "open-pr"), baseRefName: "main" }],
      ["o-pr", { state: "MERGED", headRefOid: tip(other, "o-pr"), baseRefName: "main" }],
      // A stacked pull request merged into its parent branch, not into the default branch.
      ["stacked", { state: "MERGED", headRefOid: tip(repo, "stacked"), baseRefName: "parent" }],
      // An older pull request of a branch with this name. The new branch never got a commit, so it is behind that head.
      ["reused", { state: "MERGED", headRefOid: tip(repo, "unmerged"), baseRefName: "main" }],
      ["dropped", { state: "MERGED", headRefOid: droppedHead, baseRefName: "main" }],
      ["rebased-dropped", { state: "MERGED", headRefOid: rebasedHead, baseRefName: "main" }],
    ]);
    const prReads: string[] = [];
    const pr = async ({ target }: { target?: string }) => {
      prReads.push(target ?? "");
      if (!githubAvailable) return { ok: false, pr: null, stderr: "gh: command not found" } as never;
      const found = target ? prs.get(target) : undefined;
      return { ok: true, pr: found ? { ...found, number: 1, headRefName: target, mergedAt: null } as never : null, stderr: "" } as never;
    };
    let failRemoval: string | null = null;
    const statusCalls: string[][] = [];
    let gitReads = 0;
    let clock = Date.parse("2027-01-01T00:00:00.000Z");
    const runtime = createWorkspaceCleanupRuntime({ store: () => store, hasTerminals: () => false, pr, now: () => clock,
      git: async (cwd, args) => {
        gitReads++;
        if (args.includes("status")) statusCalls.push(args);
        if (failRemoval && args[0] === "worktree" && args[1] === "remove" && args.includes(failRemoval)) return { ok: false, code: 1, stdout: "", stderr: "refused" };
        try { return { ok: true, code: 0, stdout: execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), stderr: "" }; }
        catch (error) { return { ok: false, code: 1, stdout: "", stderr: String(error) }; }
      } });
    const snapshot = (repository: string) => ({
      refs: git(repository, "show-ref"), worktrees: git(repository, "worktree", "list", "--porcelain"),
      registry: JSON.stringify(store.loadRepositoryRegistry()), state: JSON.stringify(store.readWorkspaceCleanupState()),
      archives: JSON.stringify(store.listArchivedWorkspacesPersistence()),
    });
    const leftById = (report: WorkspaceTidyReport) => Object.fromEntries(report.left.map(row => [row.id, [row.reason, row.detail]]));

    if (process.argv[2] === "confirmed") {
      const before = gitReads;
      const listed = await runtime.listForDialog(false, [], undefined, { repositoryPath: repo, registryOnly: true });
      assert.equal(gitReads, before, "The first list reads only registered workspace identities");
      assert.ok(listed.rows.some(row => row.id === "merged"));
      assert.ok(listed.rows.every(row => row.repositoryPath === repo));
      const dry = await runtime.tidy({ repositoryPath: repo, dryRun: true, includeSelection: true });
      const chosen = (id: string) => dry.archived.find(item => item.workspaceId === id)!.selection!;
      const original = chosen("merged");
      const moved = chosen("squashed");
      commitFile(paths.squashed!, "later.txt", "later", "test: branch moved after preview");
      const report = await runtime.tidy({ repositoryPath: repo, confirmed: [original, moved], deleteBranch: true });
      assert.deepEqual(report.archived.map(row => [row.workspaceId, row.detail]), [["merged", undefined]]);
      assert.deepEqual(leftById(report).squashed, ["checkFailed", "checkoutTipChanged"]);
      assert.ok(existsSync(paths.squashed!) && existsSync(paths["pr-merged"]!), "Moved and unselected worktrees stay");
      assert.equal(branchExists(repo, "merged"), false);
      const restore = () => runtime.act({ repositoryPath: repo, workspaceId: "merged", action: "restore" });
      mkdirSync(paths.merged!);
      writeFileSync(join(paths.merged!, "existing"), "unrelated");
      assert.equal((await restore()).ok, false);
      assert.equal(readFileSync(join(paths.merged!, "existing"), "utf8"), "unrelated");
      rmSync(paths.merged!, { recursive: true });
      git(repo, "branch", "merged", "main");
      assert.equal((await restore()).reason, "archiveBranchMoved");
      assert.ok(store.listArchivedWorkspacesPersistence().some(row => row.workspaceId === "merged"));
      git(repo, "branch", "-d", "merged");
      assert.equal((await restore()).ok, true);
      assert.equal(tip(repo, "merged"), original.tip);
      const kept = chosen("notes");
      const retained = await runtime.tidy({ repositoryPath: repo, confirmed: [kept] });
      assert.equal(retained.archived[0]?.workspaceId, "notes");
      git(repo, "branch", "-D", "notes");
      const history = await runtime.act({ repositoryPath: repo, workspaceId: "notes", action: "restore" });
      assert.deepEqual([history.ok, history.readOnly, existsSync(paths.notes!)], [true, true, false]);
      return;
    }

    if (process.argv[2] === "delay") {
      runtime.automaticTidy({ repositoryPath: other, enabled: true, delayHours: 24 });
      const [first] = await runtime.runAutomaticTidy();
      assert.equal(first!.archived.length, 0);
      assert.deepEqual(leftById(first!)["o-ok"], ["checkFailed", "automaticTidyDelay"]);
      clock += 23 * 3_600_000;
      assert.equal((await runtime.runAutomaticTidy())[0]!.archived.length, 0);
      clock += 3_600_000;
      assert.ok((await runtime.runAutomaticTidy())[0]!.archived.some(row => row.workspaceId === "o-ok"));
      assert.equal((await runtime.act({ repositoryPath: other, workspaceId: "o-ok", action: "restore" })).ok, true);
      const [afterRestore] = await runtime.runAutomaticTidy();
      assert.deepEqual(leftById(afterRestore!)["o-ok"], ["needsYou", "recentlyRestored"]);
      assert.equal(existsSync(otherPaths["o-ok"]!), true);
      return;
    }

    if (process.argv[2] === "automatic") {
      // GitHub is unreachable for this whole run: Git evidence still tidies.
      githubAvailable = false;
      assert.deepEqual(runtime.automaticTidy(), { repositories: [] }, "Automatic tidying is off by default");
      const untouched = [snapshot(repo), snapshot(other)];
      assert.deepEqual(await runtime.runAutomaticTidy(), [], "No repository opted in");
      assert.deepEqual([snapshot(repo), snapshot(other)], untouched);
      assert.throws(() => runtime.automaticTidy({ repositoryPath: join(root, "unregistered"), enabled: true }), /repositoryNotRegistered/);
      assert.deepEqual(runtime.automaticTidy({ repositoryPath: `${other}/`, enabled: true }), { repositories: [other] });
      assert.deepEqual((store.readWorkspaceCleanupState() as { automaticTidy?: string[] }).automaticTidy, [other], "The opt-in is stored in the cleanup state");

      const repoBefore = { refs: git(repo, "show-ref"), worktrees: git(repo, "worktree", "list", "--porcelain") };
      failRemoval = otherPaths["o-fail"]!;
      const [first, ...rest] = await runtime.runAutomaticTidy();
      assert.equal(rest.length, 0, "Only the opted-in repository runs");
      assert.deepEqual({ refs: git(repo, "show-ref"), worktrees: git(repo, "worktree", "list", "--porcelain") }, repoBefore, "A repository that did not opt in is untouched");
      // The row that failed is reported and the row after it still ran.
      assert.deepEqual(first!.archived.map(row => [row.workspaceId, row.evidence]), [["o-ok", "content"], ["o-also", "content"]]);
      assert.deepEqual(leftById(first!), { "o-fail": ["checkFailed", "worktreeRemoveFailed"], "o-pr": ["notMerged", "unpushedCommits"] },
        "Without GitHub a merged pull request is simply not evidence");
      assert.equal(existsSync(otherPaths["o-fail"]!), true);
      assert.equal(branchExists(other, "o-fail"), true);
      assert.equal(branchExists(other, "o-ok"), true, "An archived workspace keeps its branch");
      assert.equal(existsSync(otherPaths["o-also"]!), false);
      const recent = (await runtime.list()).recent.filter(item => item.repositoryPath === other);
      assert.deepEqual(recent.map(item => [item.workspaceId, item.action, item.ok, item.automatic]).sort(),
        [["o-also", "archive", true, true], ["o-fail", "archive", false, true], ["o-ok", "archive", true, true]], "Recent cleanup records each automatic action as automatic");

      // A row that failed automatically is not tried again within a day.
      failRemoval = null;
      const [second] = await runtime.runAutomaticTidy();
      assert.deepEqual(second!.archived, []);
      assert.deepEqual(leftById(second!)["o-fail"], ["checkFailed", "automaticRetryLater"]);
      assert.equal(existsSync(otherPaths["o-fail"]!), true);
      clock += 2 * 86_400_000;
      const [third] = await runtime.runAutomaticTidy();
      assert.deepEqual(third!.archived.map(row => row.workspaceId), ["o-fail"]);
      assert.equal(existsSync(otherPaths["o-fail"]!), false);

      assert.deepEqual(runtime.automaticTidy({ repositoryPath: other, enabled: false }), { repositories: [] });
      assert.deepEqual(await runtime.runAutomaticTidy(), []);
      return;
    }

    // A dry run reports what a real run would do and changes nothing.
    const before = snapshot(repo);
    const dry = await runtime.tidy({ repositoryPath: repo, dryRun: true });
    assert.deepEqual(snapshot(repo), before, "A dry run changes no ref, worktree, registry, cleanup state or archive");
    for (const id of ids) assert.equal(existsSync(paths[id]!), true, id);
    // `dropped` and `rebased-dropped` count as finished: their pull request merged the commit they are on.
    // The commits that were reset away afterwards are safe, because tidy keeps the branch and its reflog.
    assert.deepEqual(dry.archived.map(row => [row.workspaceId, row.evidence]), [["pr-merged", "pullRequest"], ["squashed", "content"], ["merged", "ancestry"],
      ["dropped", "pullRequest"], ["rebased-dropped", "pullRequest"], ["notes", "content"], ["many-notes", "content"]]);
    assert.deepEqual(leftById(dry), {
      never: ["noWorkOfItsOwn", null],
      abandoned: ["noWorkOfItsOwn", null],
      unmerged: ["notMerged", "unpushedCommits"],
      "open-pr": ["notMerged", null],
      dirty: ["uncommittedChanges", "changedFiles"],
      hidden: ["uncommittedChanges", "hiddenChanges"],
      running: ["inUse", "runningTurn"],
      current: ["inUse", "currentWorkspace"],
      parent: ["notMerged", "unpushedCommits"],
      "held-child": ["inUse", "subagentResultPending"],
      stacked: ["notMerged", null],
      reused: ["noWorkOfItsOwn", null],
      secrets: ["uncommittedChanges", "ignoredFilesNotSaved"],
      "big-notes": ["uncommittedChanges", "ignoredFilesNotSaved"],
      "big-folder": ["uncommittedChanges", "ignoredFilesNotSaved"],
    }, "Leftover branches are not tidied and not reported");
    // A dry run does not even refresh a checkout's index.
    assert.equal(statusCalls.length > 0 && statusCalls.every(args => args[0] === "--no-optional-locks"), true, "A dry run reads status without touching the index");

    const archivedIds = ["pr-merged", "squashed", "merged", "dropped", "rebased-dropped", "notes", "many-notes"];
    const leftIds = ["never", "abandoned", "unmerged", "open-pr", "dirty", "hidden", "running", "current", "parent", "held-child", "stacked", "reused", "secrets", "big-notes", "big-folder"];
    // Every local branch, of an archived workspace, of one that was left, and every leftover branch.
    const leftBranches = [...archivedIds, ...leftIds, ...leftovers];
    const leftRefs = () => leftBranches.map(branch => `${branch} ${tip(repo, branch)}`);
    const leftRefsBefore = leftRefs();
    const otherBefore = snapshot(other);
    const report = await runtime.tidy({ repositoryPath: repo });
    assert.deepEqual(report, dry, "The real run reports exactly what the dry run announced");
    assert.equal(prReads.some(target => target.startsWith("left-")), false, "No leftover branch was read");

    // Finished workspaces are archived: the checkout is gone, the history and the branch stay.
    for (const id of archivedIds) {
      assert.equal(existsSync(paths[id]!), false, id);
      assert.equal(branchExists(repo, id), true, id);
      assert.ok(store.listArchivedWorkspacesPersistence().some(record => record.workspaceId === id), id);
    }
    // No branch was deleted or moved, whether its workspace was archived, left, or it is a leftover branch.
    assert.deepEqual(leftRefs(), leftRefsBefore);
    // The archive kept a copy of the note and of the ignored folder of one's own, and none of the build output.
    const copies = archiveSensitiveFilesPath(store.appDataPath, "notes");
    assert.equal(readFileSync(join(copies, "notes.local.md"), "utf8"), "my notes");
    assert.equal(readFileSync(join(copies, "ideas", "idea.md"), "utf8"), "an idea");
    assert.equal(existsSync(join(copies, "dist")), false);
    const journal = archiveSensitiveFilesPath(store.appDataPath, "many-notes");
    for (let index = 0; index < 21; index += 1) assert.equal(readFileSync(join(journal, "journal", `day-${index}.local.md`), "utf8"), `day ${index}`);
    // A commit that was made and reset away before the tidy is still in the archived workspace's branch reflog,
    // also when it was rebased first: nothing a later `git reset` could bring back is lost.
    assert.ok(git(repo, "reflog", "show", "--format=%H", "refs/heads/dropped").split("\n").includes(droppedCommit));
    assert.ok(git(repo, "reflog", "show", "--format=%H", "refs/heads/rebased-dropped").split("\n").includes(rebasedCommit));
    assert.equal(statSync(join(paths["big-notes"]!, "notes.local.md")).size, 1024 * 1024 + 1);
    assert.equal(readFileSync(join(paths["big-folder"]!, "ideas", "todo.md"), "utf8"), "do this");
    assert.equal(statSync(join(paths["big-folder"]!, "ideas", "spec.pdf")).size, 1024 * 1024 + 1);
    for (const id of leftIds) {
      assert.equal(existsSync(paths[id]!), true, id);
      assert.equal(store.listArchivedWorkspacesPersistence().some(record => record.workspaceId === id), false, id);
    }
    assert.equal(existsSync(join(paths.dirty!, "notes.md")), true);
    assert.equal(readFileSync(join(paths.hidden!, "hidden.txt"), "utf8"), "edited while hidden");
    assert.deepEqual({ ...snapshot(other), state: "", archives: "", registry: "" }, { ...otherBefore, state: "", archives: "", registry: "" }, "Another project is untouched");
    const recent = (await runtime.list()).recent.filter(item => item.repositoryPath === repo);
    assert.equal(recent.length, archivedIds.length);
    assert.ok(recent.every(item => item.ok && !item.automatic), "A tidy the user asked for is not recorded as automatic");

    // Nothing is finished any more: a second run does nothing.
    const again = await runtime.tidy({ repositoryPath: repo });
    assert.deepEqual(again.archived, []);
    assert.deepEqual(leftById(again), leftById(dry));
    // Restoring a tidied workspace brings back its checkout and its copied notes: the branch is still there.
    const restored = await runtime.act({ action: "restore", workspaceId: "notes", repositoryPath: repo });
    assert.equal(restored.ok, true, restored.reason ?? "");
    assert.equal(restored.readOnly, false);
    assert.equal(readFileSync(join(paths.notes!, "notes.local.md"), "utf8"), "my notes");
    assert.equal(readFileSync(join(paths.notes!, "ideas", "idea.md"), "utf8"), "an idea");
    await assert.rejects(runtime.tidy({ repositoryPath: join(root, "unregistered") }), /repositoryNotRegistered/);
  } finally {
    store.close();
    workspaceExecutionGate.setArchiveReader(() => []);
    for (const id of [...ids, ...otherIds]) workspaceExecutionGate.resume(id);
    rmSync(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
