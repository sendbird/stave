import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteStore } from "../../electron/persistence/sqlite-store";
import { createWorkspaceCleanupRuntime } from "../../electron/host-service/workspace-cleanup-runtime";
import { withCreatedWorkspace } from "../../electron/host-service/repository-registry-update";
import { workspaceExecutionGate } from "../../electron/shared/workspace-execution-gate";
import { buildDelegatedTaskRunId, buildDelegatedTaskStepId, DELEGATED_TASK_DETACHED_REASON } from "../../src/lib/runs/delegated-task";
import { createPendingRun, createPendingRunStep, RUN_LEDGER_SCHEMA_VERSION } from "../../src/lib/runs/run-domain";

/**
 * Delegated child workspaces with a real SQLite store (ledger, registry,
 * snapshots, archives) and real Git: the nesting survives a restart, and the
 * automatic cleanup archives a child only once its rules hold, through the
 * ordinary archive, keeping its branch.
 */
async function main() {
  const root = mkdtempSync(join(tmpdir(), "delegated-cleanup-runtime-"));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com" };
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const calls: string[][] = [];
  const NOW = "2026-11-25T00:00:00.000Z";
  try {
    const repo = join(root, "repository");
    git(root, "init", "-b", "main", repo);
    git(repo, "commit", "--allow-empty", "-m", "initial");
    const worktree = (name: string, branch: string, from: string) => { const path = join(repo, ".stave", "workspaces", name); git(repo, "worktree", "add", "-b", branch, path, from); return realpathSync(path); };
    const parent = worktree("parent", "parent-branch", "main");
    // Local parent work that no remote has: the ordinary automatic archive would refuse it as unpushed.
    writeFileSync(join(parent, "parent.txt"), "parent");
    git(parent, "add", "parent.txt");
    git(parent, "commit", "-m", "parent work");
    const child = worktree("subagent-key", "subagent-key", "parent-branch");
    const released = worktree("subagent-released", "subagent-released", "parent-branch");
    const dbPath = join(root, "state.sqlite");
    let store = new SqliteStore({ dbPath, runMaintenance: false });
    store.saveRepositoryRegistry({ repositories: [{ repositoryPath: repo, repositoryName: "Repository", lastOpenedAt: "2026-01-01", defaultBranch: "main",
      workspaces: [{ id: "base", name: "Default", updatedAt: NOW }, { id: "ws-parent", name: "Parent work", updatedAt: NOW }, { id: "ws-child", name: "subagent-key", updatedAt: NOW }, { id: "ws-released", name: "subagent-released", updatedAt: NOW }],
      activeWorkspaceId: "base",
      workspacePathById: { base: repo, "ws-parent": parent, "ws-child": child, "ws-released": released },
      workspaceBranchById: { base: "main", "ws-parent": "parent-branch", "ws-child": "subagent-key", "ws-released": "subagent-released" },
      workspaceDefaultById: { base: true, "ws-parent": false, "ws-child": false, "ws-released": false } }] });
    const task = (id: string, parentTaskId?: string) => ({ id, title: id, provider: "codex" as const, updatedAt: NOW, unread: false, ...(parentTaskId ? { parentTaskId } : {}) });
    store.upsertWorkspace({ id: "base", name: "Default", snapshot: { activeTaskId: "", tasks: [], messagesByTask: {} } });
    store.upsertWorkspace({ id: "ws-parent", name: "Parent work", snapshot: { activeTaskId: "parent-task", tasks: [task("parent-task")], messagesByTask: {} } });
    store.upsertWorkspace({ id: "ws-child", name: "subagent-key", snapshot: { activeTaskId: "child-task", tasks: [task("child-task", "parent-task")], messagesByTask: {} } });
    store.upsertWorkspace({ id: "ws-released", name: "subagent-released", snapshot: { activeTaskId: "released-task", tasks: [task("released-task")], messagesByTask: {} } });
    // Two delegations as the coordinator records them: one completes with an answer, one is detached.
    const delegate = (key: string, workspaceId: string, taskId: string) => {
      const runId = buildDelegatedTaskRunId({ parentTaskId: "parent-task", delegationKey: key });
      const stepId = buildDelegatedTaskStepId(runId);
      store.claimRunStep({
        run: createPendingRun({ id: runId, kind: "delegated-task", origin: { kind: "task", id: "parent-task" }, ownership: { repositoryPath: repo, workspaceId, taskId },
          policy: { maxAttempts: 3, timeoutMs: 86_400_000, maxTurns: 200, maxOutputBytes: 1_048_576, maxEvents: 4_096 },
          provenance: { createdBy: "delegated-task-coordinator", schemaVersion: RUN_LEDGER_SCHEMA_VERSION }, now: NOW }),
        step: createPendingRunStep({ id: stepId, runId, kind: "delegated-task-turn", target: { taskId, workspaceId, turnId: null, providerId: "codex" }, dependencyIds: [], inputHash: "a".repeat(64), now: NOW }),
        executionId: `exec-${key}`, idempotencyKey: key, now: NOW,
      });
      return { runId, stepId, executionId: `exec-${key}` };
    };
    const childRun = delegate("key", "ws-child", "child-task");
    const releasedRun = delegate("released", "ws-released", "released-task");
    store.cancelRunStep({ ...releasedRun, idempotencyKey: "detach:released", error: DELEGATED_TASK_DETACHED_REASON, now: NOW });
    assert.deepEqual(store.delegatedAnswers.listWorkspaceLinks().map(link => [link.childWorkspaceId, link.parentWorkspaceId, link.phase]), [["ws-child", "ws-parent", "running"]],
      "Only the delegation that still owns its workspace nests it; the detached one is released");

    // The nesting is read from durable rows, so a restart sees it unchanged.
    store.close();
    store = new SqliteStore({ dbPath, runMaintenance: false });
    assert.deepEqual(store.delegatedAnswers.listWorkspaceLinks().map(link => [link.childWorkspaceId, link.parentWorkspaceId]), [["ws-child", "ws-parent"]]);

    let clock = Date.parse("2027-01-01T00:00:00.000Z");
    const runtime = createWorkspaceCleanupRuntime({ store: () => store, hasTerminals: () => false, now: () => clock,
      pr: async () => ({ ok: true, pr: null, stderr: "" }),
      git: async (cwd, args) => {
        calls.push(args);
        try { return { ok: true, code: 0, stdout: execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), stderr: "" }; }
        catch (error) { return { ok: false, code: 1, stdout: "", stderr: String(error) }; }
      } });
    if (process.argv.includes("--task")) {
      const taskId = "parent-task";
      const list = async () => (await runtime.listForDialog(false, [], undefined, { taskId })).rows;
      const childRow = async () => (await list()).find(row => row.id === "ws-child")!;
      assert.deepEqual((await runtime.listForDialog(false, [], undefined, { taskId: "another-task" })).rows, []);
      assert.ok((await childRow()).blockers.includes("subagentActive"));
      assert.ok(!(await list()).some(row => row.id === "ws-parent" || row.id === "base"));
      assert.ok(!(await list()).some(row => row.id === "ws-released" && !row.blockers.length));
      store.completeRunStep({ ...childRun, idempotencyKey: "task:completed", resultArtifactRef: "stave://workspace/ws-child/task/child-task/turn/t1",
        detail: { code: "child-turn-completed", responseText: "Done." }, now: NOW });
      assert.ok((await childRow()).blockers.includes("subagentResultPending"));
      const sequence = store.listRunReceipts({ runId: childRun.runId }).find(receipt => receipt.type === "completed")!.sequence;
      store.delegatedAnswers.recordDelivered({ answers: [{ runId: childRun.runId, sequence }], parentTurnId: "parent-turn-2", now: NOW });
      const ready = await childRow();
      assert.deepEqual(ready.blockers, [], "The parent holds the unpushed local commit");
      assert.equal(ready.taskHead, git(child, "rev-parse", "HEAD").trim());
      const approval = {
        taskId, action: "archive" as const, workspaceId: ready.id, repositoryPath: repo, confirmedTaskHead: ready.taskHead,
        confirmedCheckout: { path: ready.path, branch: ready.branch, linked: false },
      };
      for (const override of [{ taskId: "another-task" }, { force: true }, { deleteBranch: true }, { action: "delete" as const },
        { confirmedTaskHead: undefined }, { confirmedCheckout: undefined }, { confirmedCheckout: { ...approval.confirmedCheckout, path: parent } }]) {
        assert.equal((await runtime.act({ ...approval, ...override })).ok, false);
      }
      writeFileSync(join(child, "draft.md"), "do not remove");
      assert.equal((await runtime.act(approval)).reason, "changedFiles");
      git(child, "add", "draft.md");
      git(child, "commit", "-m", "draft");
      git(child, "update-ref", "refs/remotes/origin/subagent-key", "HEAD");
      assert.ok((await childRow()).blockers.includes("taskUnmerged"), "A pushed change is not a merged change");
      assert.equal((await runtime.act({ ...approval, confirmedTaskHead: git(child, "rev-parse", "HEAD").trim() })).reason, "taskUnmerged");
      git(parent, "merge", "--ff-only", "subagent-key");
      assert.equal((await runtime.act(approval)).reason, "ownershipChanged", "The old approval no longer covers this commit");
      assert.equal(existsSync(child), true);
      const current = await childRow();
      // An ordinary creation can arrive after the approval, without any child task.
      // Keep it and its parent until a new preview has included it.
      const nested = worktree("ordinary", "ordinary", "subagent-key");
      const nestedId = "ws-ordinary";
      const request = store.delegatedAnswers.origins.reserve({ workspaceId: nestedId, repositoryPath: repo, path: nested,
        branch: "ordinary", parentTaskId: "child-task", parentWorkspaceId: ready.id, source: "create" });
      store.saveRepositoryRegistry({ repositories: [withCreatedWorkspace(store.loadRepositoryRegistry()[0]!, {
        id: nestedId, name: "Ordinary", branch: "ordinary", path: nested, now: NOW, select: false,
      })] });
      store.upsertWorkspace({ id: nestedId, name: "Ordinary", snapshot: { activeTaskId: "", tasks: [], messagesByTask: {} } });
      store.delegatedAnswers.origins.registered(request);
      assert.equal((await runtime.act({ ...approval, confirmedTaskHead: current.taskHead })).reason, "subagentHasNested");
      const ordered = (await list()).filter(row => !row.blockers.length);
      assert.deepEqual(ordered.map(row => row.id), [nestedId, "ws-child"]);
      const nestedResult = await runtime.act({ ...approval, workspaceId: nestedId, confirmedTaskHead: ordered[0]!.taskHead,
        confirmedCheckout: { path: nested, branch: "ordinary", linked: false } });
      assert.equal(nestedResult.ok, true, String(nestedResult.reason));
      const archived = await runtime.act({ ...approval, confirmedTaskHead: current.taskHead });
      assert.equal(archived.ok, true, String(archived.reason));
      assert.equal(existsSync(child), false);
      assert.equal(git(repo, "rev-parse", "subagent-key").trim(), current.taskHead);
      assert.equal((await childRow()).archived, true, "The task still accounts for archived work");
      assert.equal((await runtime.act(approval)).ok, false);
      store.close();
      return;
    }
    if (process.argv.includes("--unclaimed")) {
      const prepared = worktree("rejected-delegation", "rejected-delegation", "main");
      const preparation = { workspaceId: "ws-rejected", repositoryPath: repo,
        confirmedCheckout: { path: prepared, branch: "rejected-delegation", linked: false } };
      const registered = withCreatedWorkspace(store.loadRepositoryRegistry()[0]!, {
        id: preparation.workspaceId, name: "Rejected delegation", branch: preparation.confirmedCheckout.branch, path: prepared, now: NOW, select: false,
      });
      assert.equal(registered.activeWorkspaceId, "base");
      store.saveRepositoryRegistry({ repositories: [registered] });
      store.upsertWorkspace({
        id: preparation.workspaceId, name: "Rejected delegation", snapshot: {
          activeTaskId: "", tasks: [task("user-started-task")], messagesByTask: {},
        },
      });
      assert.equal((await runtime.archiveUnclaimedDelegation(preparation)).reason, "ownershipChanged");
      store.removeTaskFromWorkspace({ workspaceId: preparation.workspaceId, taskId: "user-started-task" });
      writeFileSync(join(prepared, "draft.md"), "Keep this work");
      assert.equal((await runtime.archiveUnclaimedDelegation(preparation)).ok, false);
      assert.equal(existsSync(join(prepared, "draft.md")), true);
      rmSync(join(prepared, "draft.md"));
      const archive = await runtime.archiveUnclaimedDelegation(preparation);
      assert.equal(archive.ok, true, String(archive.reason));
      assert.equal(existsSync(prepared), false);
      assert.equal(git(repo, "rev-parse", "rejected-delegation"), git(repo, "rev-parse", "main"), "The branch is kept and can restore the archived workspace");
      assert.deepEqual(calls.flat().filter(arg => arg === "--force" || arg === "-f" || arg === "-D"), []);
      store.close();
      return;
    }
    const kept = async () => (await runtime.annotateDelegatedChildren((await runtime.list()).rows)).find(row => row.id === "ws-child")?.subagent?.kept;

    // Still running: kept.
    assert.deepEqual(await runtime.sweepDelegatedChildren(), []);
    assert.deepEqual(await kept(), ["subagentActive"]);
    // The optional inactivity policy leaves a child its delegation still holds,
    // even one with nothing unpushed that the policy would otherwise archive.
    const remote = join(root, "remote.git");
    git(root, "init", "--bare", "-b", "main", remote);
    git(repo, "remote", "add", "origin", remote);
    git(child, "push", "-u", "origin", "subagent-key");
    runtime.configure({ merged: { enabled: false, value: 1 }, inactive: { enabled: true, value: 1 }, archived: { enabled: false, value: 30 }, maximum: { enabled: false, value: 10 } });
    const policyRun = (await runtime.runNow()).results;
    assert.deepEqual(policyRun.filter(result => result.workspaceId === "ws-child"), []);
    assert.equal(existsSync(child), true, "The inactivity policy does not archive a running child");
    // The released workspace is an ordinary one now, so the same policy archives it; bring it back.
    assert.deepEqual(policyRun.filter(result => result.workspaceId === "ws-released").map(result => result.ok), [true]);
    assert.equal((await runtime.act({ action: "restore", workspaceId: "ws-released", repositoryPath: repo })).ok, true);
    runtime.configure({ merged: { enabled: false, value: 1 }, inactive: { enabled: false, value: 30 }, archived: { enabled: false, value: 30 }, maximum: { enabled: false, value: 10 } });

    // Finished with an answer the parent has not received, and a commit of its own.
    writeFileSync(join(child, "result.txt"), "result");
    git(child, "add", "result.txt");
    git(child, "commit", "-m", "child result");
    store.completeRunStep({ ...childRun, idempotencyKey: "child:exec-key:completed", resultArtifactRef: "stave://workspace/ws-child/task/child-task/turn/t1",
      detail: { code: "child-turn-completed", responseText: "Done." }, now: NOW });
    assert.deepEqual(await runtime.sweepDelegatedChildren(), []);
    assert.deepEqual(await kept(), ["subagentResultPending", "subagentUniqueCommits"]);
    const listedRow = (await runtime.annotateDelegatedChildren((await runtime.list()).rows)).find(row => row.id === "ws-child")!;
    assert.equal(listedRow.subagent?.parentName, "Parent work", "Clean up workspaces names the parent");

    // The parent's next turn carries the answer; the commit is still only the child's.
    const sequence = store.listRunReceipts({ runId: childRun.runId }).find(receipt => receipt.type === "completed")!.sequence;
    store.delegatedAnswers.recordDelivered({ answers: [{ runId: childRun.runId, sequence }], parentTurnId: "parent-turn-2", now: NOW });
    assert.deepEqual(await runtime.sweepDelegatedChildren(), []);
    assert.deepEqual(await kept(), ["subagentUniqueCommits"]);
    assert.equal(existsSync(child), true);

    // An untracked file keeps it too, even once the commit is merged.
    git(parent, "merge", "--ff-only", "subagent-key");
    writeFileSync(join(child, "notes.md"), "draft");
    assert.deepEqual(await runtime.sweepDelegatedChildren(), []);
    assert.deepEqual(await kept(), ["subagentChangedFiles"]);
    rmSync(join(child, "notes.md"));

    // A tracked file Git hides from status is still found before the worktree goes.
    git(child, "update-index", "--assume-unchanged", "result.txt");
    writeFileSync(join(child, "result.txt"), "edited while hidden");
    assert.equal(git(child, "status", "--porcelain").trim(), "", "Git status does not show the hidden edit");
    const hidden = await runtime.sweepDelegatedChildren();
    assert.deepEqual(hidden.map(result => [result.workspaceId, result.ok, result.reason]), [["ws-child", false, "hiddenChanges"]]);
    assert.equal(existsSync(child), true, "The hidden edit is kept");
    git(child, "update-index", "--no-assume-unchanged", "result.txt");
    writeFileSync(join(child, "result.txt"), "result");
    // A failed automatic archive is not retried for a day.
    clock += 2 * 86_400_000;

    // Every rule holds: archived through the ordinary archive, the branch kept.
    const results = await runtime.sweepDelegatedChildren();
    assert.deepEqual(results.map(result => [result.workspaceId, result.action, result.ok, result.reason]), [["ws-child", "archive", true, null]]);
    assert.equal(existsSync(child), false, "The worktree is removed");
    assert.equal(git(repo, "log", "-1", "--format=%s", "subagent-key").trim(), "child result", "The branch and its commit stay");
    assert.ok(store.listArchivedWorkspacesPersistence().some(record => record.workspaceId === "ws-child"), "Restorable from Clean up workspaces");
    assert.ok((await runtime.list()).recent.some(item => item.workspaceId === "ws-child" && item.automatic && item.ok), "Listed under Recent cleanup");
    assert.deepEqual(store.delegatedAnswers.listWorkspaceLinks(), [], "An archived child no longer nests");
    // The released workspace was never a candidate.
    assert.equal(existsSync(released), true);
    // Restored by the user: it nests again, and the sweep leaves it until the user archives it.
    const restored = await runtime.act({ action: "restore", workspaceId: "ws-child", repositoryPath: repo });
    assert.equal(restored.ok, true, String(restored.reason));
    assert.equal(existsSync(child), true);
    assert.deepEqual(await runtime.sweepDelegatedChildren(), []);
    assert.deepEqual(await kept(), ["subagentRestored"]);
    assert.equal(existsSync(child), true, "A restored child is not archived again automatically");
    const archivedAgain = await runtime.act({ action: "archive", workspaceId: "ws-child", repositoryPath: repo, preserveLocalWork: true });
    assert.equal(archivedAgain.ok, true, String(archivedAgain.reason));
    const holds = Object.keys((store.readWorkspaceCleanupState() as { userRestoredAt?: Record<string, number> } | null)?.userRestoredAt ?? {});
    assert.deepEqual(holds, [JSON.stringify([repo, "ws-released"])], "Archiving again ends the child's restore hold");

    assert.deepEqual(calls.flat().filter(arg => arg === "--force" || arg === "-f" || arg === "-D"), []);
    store.close();
  } finally {
    workspaceExecutionGate.setArchiveReader(() => []);
    rmSync(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
