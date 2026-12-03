import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteStore } from "../../electron/persistence/sqlite-store";
import { createWorkspaceCleanupRuntime } from "../../electron/host-service/workspace-cleanup-runtime";
import { workspaceExecutionGate } from "../../electron/shared/workspace-execution-gate";

// A squash merge puts a branch's changes in the default branch under a new commit id.
// Real Git and SQLite; only the pull request service is faked.
async function main() {
  const root = mkdtempSync(join(tmpdir(), "workspace-cleanup-squash-"));
  const env = { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com" };
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const store = new SqliteStore({ dbPath: join(root, "state.sqlite"), runMaintenance: false });
  const ids = ["squashed", "behind", "rewritten", "open-pr", "unmerged", "reverted", "driven", "default-driven", "text-driven", "moved", "taken", "pushed"];
  try {
    const repo = join(root, "repository");
    git(root, "init", "-b", "main", repo);
    writeFileSync(join(repo, "shared.txt"), "one\n");
    // A merge driver that resolves every conflict in `driven.txt` by keeping the base's side.
    writeFileSync(join(repo, "driven.txt"), "one\n");
    writeFileSync(join(repo, "default-driven.txt"), "one\n");
    writeFileSync(join(repo, "text-driven.txt"), "one\n");
    writeFileSync(join(repo, ".gitattributes"), "driven.txt merge=keepbase\n");
    git(repo, "config", "merge.keepbase.driver", "true");
    git(repo, "add", "shared.txt", "driven.txt", "default-driven.txt", "text-driven.txt", ".gitattributes");
    git(repo, "commit", "-m", "test: initial");
    const remote = join(root, "remote.git");
    git(root, "init", "--bare", remote);
    git(repo, "remote", "add", "origin", remote);
    git(repo, "push", "-u", "origin", "main");

    const paths = Object.fromEntries(ids.map(id => [id, join(root, id)]));
    for (const id of ids) git(repo, "worktree", "add", "-b", id, paths[id]!, "main");
    store.saveRepositoryRegistry({ repositories: [{ repositoryPath: repo, repositoryName: "Repository", lastOpenedAt: "2026-01-01", defaultBranch: "main",
      workspaces: [{ id: "base", name: "Default", updatedAt: "2026-01-01" }, ...ids.map(id => ({ id, name: id, updatedAt: "2026-01-01" }))], activeWorkspaceId: "base",
      workspacePathById: { base: repo, ...paths }, workspaceBranchById: { base: "main", ...Object.fromEntries(ids.map(id => [id, id])) },
      workspaceDefaultById: { base: true, ...Object.fromEntries(ids.map(id => [id, false])) } }] });
    for (const id of ids) store.upsertWorkspace({ id, name: id, snapshot: { activeTaskId: null, tasks: [], messagesByTask: {} } });

    const prs = new Map<string, { state: "OPEN" | "MERGED" | "CLOSED"; headRefOid: string }>();
    const pr = async ({ target }: { target?: string }) => {
      const found = target ? prs.get(target) : undefined;
      return { ok: true, pr: found ? { ...found, number: 1, headRefName: target, mergedAt: null } as never : null, stderr: "" } as never;
    };
    const runtime = createWorkspaceCleanupRuntime({ store: () => store, hasTerminals: () => false, pr });
    const row = async (id: string) => (await runtime.list()).rows.find(item => item.id === id)!;
    const archive = (id: string, deleteBranch = true) => runtime.act({ action: "archive", workspaceId: id, repositoryPath: repo, ...(deleteBranch ? { deleteBranch: true } : {}) });
    const branchExists = (name: string) => git(repo, "for-each-ref", "--format=%(refname:short)", `refs/heads/${name}`) === name;
    const commitFile = (cwd: string, name: string, content: string, message: string) => {
      writeFileSync(join(cwd, name), content);
      git(cwd, "add", name);
      git(cwd, "commit", "-m", message);
    };
    const squashIntoMain = (branch: string) => {
      git(repo, "merge", "--squash", branch);
      git(repo, "commit", "-m", `squash ${branch}`);
    };

    // Every workspace gets work of its own that no remote has.
    commitFile(paths.squashed!, "squashed.txt", "squashed", "feat: squashed");
    commitFile(paths.squashed!, "squashed-2.txt", "second", "feat: squashed again");
    commitFile(paths.behind!, "behind.txt", "behind", "feat: behind");
    commitFile(paths.rewritten!, "shared.txt", "two\n", "feat: rewritten");
    commitFile(paths["open-pr"]!, "open.txt", "open", "feat: open");
    commitFile(paths.unmerged!, "unmerged.txt", "unmerged", "feat: unmerged");
    commitFile(paths.reverted!, "reverted.txt", "reverted", "feat: reverted");
    commitFile(paths.driven!, "driven.txt", "branch\n", "feat: driven");
    commitFile(paths["default-driven"]!, "default-driven.txt", "branch\n", "feat: default driven");
    commitFile(paths["text-driven"]!, "text-driven.txt", "branch\n", "feat: text driven");
    commitFile(paths.moved!, "moved.txt", "moved", "feat: moved");
    commitFile(paths.taken!, "taken.txt", "taken", "feat: taken");
    commitFile(paths.pushed!, "pushed.txt", "pushed", "feat: pushed");
    for (const id of ids) {
      const before = await row(id);
      assert.deepEqual(before.blockers, ["unpushedCommits"], `${id} starts with work only it has`);
      assert.equal(before.branchDeletable, false, id);
      assert.equal(before.reasons.includes("branchMerged"), false, id);
    }

    // The default branch's upstream has the squash while the local default branch is behind.
    squashIntoMain("behind");
    git(repo, "push", "origin", "main");
    git(repo, "reset", "--hard", "HEAD~1");
    const refsBefore = git(repo, "show-ref");
    const behind = await row("behind");
    assert.deepEqual(behind.blockers, [], "A squash on the upstream default branch is merge evidence");
    assert.ok(behind.reasons.includes("branchMerged"));
    assert.equal(behind.branchDeletable, true);
    const previewed = (await runtime.preview({ repositoryPath: repo })).rows.find(item => item.id === "behind")!;
    assert.equal(previewed.preview?.branchMerge, "merged");
    assert.equal(git(repo, "show-ref"), refsBefore, "Reading merge evidence changes no ref");
    git(repo, "reset", "--hard", "origin/main");

    // Squash-merged into the local default branch and never pushed.
    squashIntoMain("squashed");
    const squashed = await row("squashed");
    assert.deepEqual(squashed.blockers, []);
    assert.ok(squashed.reasons.includes("branchMerged"));
    assert.equal(squashed.branchDeletable, true);
    const archived = await archive("squashed");
    assert.equal(archived.ok, true, archived.reason ?? "");
    assert.equal(existsSync(paths.squashed!), false);
    assert.equal(branchExists("squashed"), false, "Git's safe deletion refuses a squash-merged branch; Stave deletes it on its own evidence");

    // The default branch rewrote the same line afterwards, so content no longer proves the merge.
    squashIntoMain("rewritten");
    commitFile(repo, "shared.txt", "three\n", "feat: later change");
    const unproven = await row("rewritten");
    assert.deepEqual(unproven.blockers, ["unpushedCommits"], "A rewritten squash is not provable by content");
    // Its merged pull request is: GitHub keeps the head the local branch is on.
    prs.set("rewritten", { state: "MERGED", headRefOid: git(repo, "rev-parse", "refs/heads/rewritten") });
    const rewritten = await row("rewritten");
    assert.deepEqual(rewritten.blockers, []);
    assert.equal(rewritten.branchDeletable, true);
    assert.equal((await archive("rewritten")).ok, true);
    assert.equal(branchExists("rewritten"), false);

    // An open pull request keeps the commits but does not make the branch deletable.
    prs.set("open-pr", { state: "OPEN", headRefOid: git(repo, "rev-parse", "refs/heads/open-pr") });
    const open = await row("open-pr");
    assert.deepEqual(open.blockers, []);
    assert.equal(open.branchDeletable, false);
    const refused = await archive("open-pr");
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, "unmergedBranch");
    assert.equal(existsSync(paths["open-pr"]!), true);
    assert.equal(branchExists("open-pr"), true);
    // Once it merges, the action reads the pull request again instead of trusting the earlier answer.
    prs.set("open-pr", { ...prs.get("open-pr")!, state: "MERGED" });
    assert.equal((await archive("open-pr")).ok, true);
    assert.equal(branchExists("open-pr"), false);

    // A pull request whose head is another commit says nothing about this branch.
    prs.set("unmerged", { state: "MERGED", headRefOid: git(repo, "rev-parse", "refs/heads/main") });
    const unmerged = await row("unmerged");
    assert.deepEqual(unmerged.blockers, ["unpushedCommits"]);
    assert.equal(unmerged.branchDeletable, false);
    const kept = await archive("unmerged");
    assert.equal(kept.ok, false);
    assert.equal(kept.reason, "unpushedCommits");
    assert.equal(existsSync(paths.unmerged!), true);
    assert.equal(branchExists("unmerged"), true);

    // A squash the default branch reverted is not in it anymore.
    squashIntoMain("reverted");
    git(repo, "revert", "--no-edit", "HEAD");
    const reverted = await row("reverted");
    assert.deepEqual(reverted.blockers, ["unpushedCommits"]);
    assert.equal(reverted.branchDeletable, false);

    // The default branch changed the same file and a merge driver would keep its side, so a
    // merge "changes nothing" although the branch's change never reached the default branch.
    commitFile(repo, "driven.txt", "main\n", "feat: main changes the driven file");
    assert.equal(git(repo, "merge-tree", "--write-tree", "main", "driven").split("\n")[0], git(repo, "rev-parse", "main^{tree}"), "The driver does drop the branch's change in a plain merge");
    const driven = await row("driven");
    assert.deepEqual(driven.blockers, ["unpushedCommits"], "A change a merge driver dropped is not merged");
    assert.equal(driven.branchDeletable, false);

    // The same with the driver set as the default for every path, with no attribute naming it.
    commitFile(repo, "default-driven.txt", "main\n", "feat: main changes the default-driven file");
    git(repo, "config", "merge.default", "keepbase");
    assert.equal(git(repo, "merge-tree", "--write-tree", "main", "default-driven").split("\n")[0], git(repo, "rev-parse", "main^{tree}"), "The default driver does drop the branch's change in a plain merge");
    const defaultDriven = await row("default-driven");
    assert.deepEqual(defaultDriven.blockers, ["unpushedCommits"], "A change the default merge driver dropped is not merged");
    assert.equal(defaultDriven.branchDeletable, false);
    git(repo, "config", "--unset", "merge.default");

    // A user-defined driver named `text`: Git picks it over its built-in text merge.
    commitFile(repo, "text-driven.txt", "main\n", "feat: main changes the text-driven file");
    git(repo, "config", "merge.text.driver", "true");
    assert.equal(git(repo, "-c", "merge.default=text", "merge-tree", "--write-tree", "main", "text-driven").split("\n")[0], git(repo, "rev-parse", "main^{tree}"), "The user's `text` driver does drop the branch's change");
    const textDriven = await row("text-driven");
    assert.deepEqual(textDriven.blockers, ["unpushedCommits"], "A change a user-defined `text` driver dropped is not merged");
    assert.equal(textDriven.branchDeletable, false);
    git(repo, "config", "--remove-section", "merge.text");

    // The branch moves to another commit between the check and the deletion: it is kept.
    squashIntoMain("moved");
    const later = git(repo, "commit-tree", "moved^{tree}", "-p", "moved", "-m", "later work only this branch has");
    const racing = createWorkspaceCleanupRuntime({ store: () => store, hasTerminals: () => false, pr,
      git: async (cwd, args) => {
        // Another Git process moves the branch at the last moment, right before the deletion that follows the checks.
        const finalDelete = (args[0] === "branch" && args[1] === "-D") || (args[0] === "update-ref" && args.includes("-d"));
        if (finalDelete && args.some(arg => arg.endsWith("moved"))) git(repo, "update-ref", "refs/heads/moved", later);
        // Another worktree checks the branch out at the last moment, on the very commit that was proven.
        if (finalDelete && args.some(arg => arg.endsWith("taken"))) git(repo, "worktree", "add", "-q", join(root, "taken-elsewhere"), "taken");
        try { return { ok: true, code: 0, stdout: execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), stderr: "" }; }
        catch (error) { return { ok: false, code: 1, stdout: String((error as { stdout?: string }).stdout ?? ""), stderr: String(error) }; }
      } });
    const raced = await racing.act({ action: "archive", workspaceId: "moved", repositoryPath: repo, deleteBranch: true });
    assert.equal(raced.reason, "branchDeleteFailed", "A branch that moved after it was proven is not deleted");
    assert.equal(git(repo, "rev-parse", "refs/heads/moved"), later, "The commit the branch moved to is still on it");

    // The branch is checked out elsewhere between the check and the deletion: its ref is put back.
    squashIntoMain("taken");
    const takenTip = git(repo, "rev-parse", "refs/heads/taken");
    const takenArchive = await racing.act({ action: "archive", workspaceId: "taken", repositoryPath: repo, deleteBranch: true });
    assert.equal(takenArchive.reason, "branchDeleteFailed", "A branch that was checked out during the deletion is not deleted");
    assert.equal(git(repo, "rev-parse", "refs/heads/taken"), takenTip, "The checked-out branch still points at its commit");
    assert.equal(git(join(root, "taken-elsewhere"), "symbolic-ref", "--short", "HEAD"), "taken");
    assert.equal(git(join(root, "taken-elsewhere"), "status", "--porcelain"), "", "The other checkout is intact");

    // A branch that is only pushed, with no upstream, is not merged: Git's safe deletion refuses it and Stave does not force it.
    git(paths.pushed!, "push", "-q", "origin", "pushed");
    const pushed = await row("pushed");
    assert.deepEqual(pushed.blockers, []);
    assert.equal(pushed.branchDeletable, true);
    const pushedArchive = await archive("pushed");
    assert.equal(pushedArchive.reason, "branchDeleteFailed");
    assert.equal(branchExists("pushed"), true, "A pushed, unmerged branch is never force-deleted");

    // A leftover branch another worktree is bisecting: its HEAD is detached, but the bisect returns to the branch.
    git(repo, "checkout", "-q", "-b", "bisected", "main");
    commitFile(repo, "bisected-1.txt", "one", "feat: bisected one");
    commitFile(repo, "bisected-2.txt", "two", "feat: bisected two");
    commitFile(repo, "bisected-3.txt", "three", "feat: bisected three");
    git(repo, "push", "-q", "-u", "origin", "bisected");
    git(repo, "checkout", "-q", "main");
    squashIntoMain("bisected");
    git(repo, "push", "-q", "origin", "--delete", "bisected");
    const bisectTree = join(root, "bisecting");
    git(repo, "worktree", "add", "-q", bisectTree, "bisected");
    git(bisectTree, "bisect", "start", "bisected", "bisected~3");
    assert.equal(git(bisectTree, "rev-parse", "--abbrev-ref", "HEAD"), "HEAD", "The bisecting worktree is on a detached HEAD");
    const bisected = await runtime.act({ action: "deleteBranch", workspaceId: "branch:bisected", repositoryPath: repo });
    assert.equal(bisected.reason, "branchDeleteFailed", "A branch a bisect will return to is in use");
    assert.equal(branchExists("bisected"), true);
    git(bisectTree, "bisect", "reset");
    assert.equal(git(bisectTree, "symbolic-ref", "--short", "HEAD"), "bisected");

    // A branch whose name ends in a no-break space, checked out in another worktree. Git allows the name
    // and prints it as it is; trimming it would make the branch look unused.
    const spaced = "aa-spaced\u00a0";
    git(repo, "branch", spaced, "main~1");
    git(repo, "worktree", "add", "-q", join(root, "spaced-elsewhere"), spaced);
    assert.ok((await runtime.list()).rows.some(item => item.id === `branch:${spaced}`), "The branch is listed under its exact name");
    const spacedDelete = await runtime.act({ action: "deleteBranch", workspaceId: `branch:${spaced}`, repositoryPath: repo });
    assert.equal(spacedDelete.ok, false, "A branch another worktree has checked out is not deleted, whatever its name ends in");
    // The test's own `git` helper trims its output, so the ref is resolved instead of printed.
    assert.match(git(repo, "rev-parse", "--verify", `refs/heads/${spaced}`), /^[0-9a-f]{40}$/, "The branch is still there");

    // The same name as the last line of Git's output: trimming the whole output would cut the name's end
    // off, and the row would name a branch that does not exist.
    const spacedLast = "zz-spaced\u00a0";
    git(repo, "branch", spacedLast, "main~1");
    assert.ok((await runtime.list()).rows.some(item => item.id === `branch:${spacedLast}`), "The last branch Git prints is listed under its exact name");
    const spacedLastDelete = await runtime.act({ action: "deleteBranch", workspaceId: `branch:${spacedLast}`, repositoryPath: repo });
    assert.equal(spacedLastDelete.ok, true, spacedLastDelete.reason ?? "");
    assert.equal(git(repo, "for-each-ref", "--format=%(objectname)", `refs/heads/${spacedLast}`), "", "A merged branch nothing uses is deleted under that name");

    // A leftover branch is checked for squash evidence when it is acted on, not in every list.
    git(repo, "branch", "leftover", "main~3");
    commitFile(repo, "filler.txt", "filler", "chore: filler");
    git(repo, "checkout", "-q", "leftover");
    commitFile(repo, "leftover.txt", "leftover", "feat: leftover");
    git(repo, "push", "-u", "origin", "leftover");
    git(repo, "checkout", "-q", "main");
    squashIntoMain("leftover");
    git(repo, "push", "origin", "--delete", "leftover");
    const leftover = (await runtime.list()).rows.find(item => item.id === "branch:leftover")!;
    assert.ok(leftover.reasons.includes("remoteBranchGone"));
    assert.equal(leftover.branchDeletable, false, "A whole list does not merge every leftover branch");
    const deleted = await runtime.act({ action: "deleteBranch", workspaceId: "branch:leftover", repositoryPath: repo });
    assert.equal(deleted.ok, true, deleted.reason ?? "");
    assert.equal(branchExists("leftover"), false);
  } finally {
    store.close();
    workspaceExecutionGate.setArchiveReader(() => []);
    for (const id of ids) workspaceExecutionGate.resume(id);
    rmSync(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
