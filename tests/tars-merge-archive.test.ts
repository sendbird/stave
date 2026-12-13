import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { TarsStore } from "../electron/persistence/tars-store";
import { TarsConversationStore } from "../electron/persistence/tars-conversation-store";
import { createTarsPrWatcher, TARS_PR_WATCH_MS, TARS_PR_EXPIRED_RECHECK_MS } from "../electron/host-service/tars-pr-watch";
import { createTarsMergeArchiver, type TarsMergeArchivePorts } from "../electron/host-service/tars-merge-archive";
import { applyAppLocale } from "../src/i18n";
import { TarsBatchRecordSchema } from "../src/lib/tars/batch";
import { buildTarsTray } from "../src/lib/tars/tray-model";
import { tarsNextAction } from "../src/lib/tars/card-view";
import { describeTarsMergeArchiveNote } from "../src/lib/tars/detail";
import { TARS_MERGE_ARCHIVE_MAX_ATTEMPTS, TARS_MERGE_ARCHIVE_RETRY_MS } from "../src/lib/tars/merge-archive";
import type { TarsResponsibility } from "../src/lib/tars/types";
import type { WorkspaceCleanupActArgs, WorkspaceCleanupRow } from "../src/lib/workspace-cleanup-contract";
import { SETTINGS } from "./tars-test-context";

const SHA = "a".repeat(40);
const cleanup: Array<() => void> = [];
afterEach(() => { for (const clean of cleanup.splice(0)) clean(); });

/**
 * Work whose merge goal waits on its open pull request, the pull request watch that
 * observes the merge, and the archiver over a cleanup runtime that only records calls.
 */
function fixture(options: { completionGoal?: "pullRequest" | "merge"; sourceWorkspaceId?: string } = {}) {
  let at = Date.now();
  const now = () => new Date(at).toISOString();
  const db = new Database(":memory:"); cleanup.push(() => { if (!db.closed) db.close(); });
  const conversations = new TarsConversationStore(db); conversations.configure(SETTINGS);
  const responsibilities = new TarsStore(db, { now });
  const create = (requestId: string, workspaceId = "source") => responsibilities.create({ requestId, title: requestId, instruction: "Repair and verify.",
    acceptanceCriteria: ["Checks pass"], completionGoal: options.completionGoal ?? "merge", workspaceId, repositoryPath: "/tmp/project", providerId: "codex" }, now());
  const id = create("work", options.sourceWorkspaceId).id;
  const get = () => responsibilities.get(id)!;
  const patch = (value: Partial<TarsResponsibility>, target = id) => responsibilities.patch(target, responsibilities.get(target)!.revision, value, now());
  // Naming the run clears an earlier verification, so the verified result is saved after it.
  patch({ agentRunId: "run", taskId: "task", executionWorkspaceId: "execution" });
  patch({ state: "resultReady", resultVerifiedRunId: "run",
    publication: { agentRunId: "run", state: "opened", failedStep: null, commit: SHA, branch: "tars/work", base: "main", commitMessage: "fix: checks", title: "fix: checks",
      url: "https://github.com/example/repo/pull/7", number: 7, error: null, reason: null, updatedAt: now() } });
  const live = { state: "OPEN", url: get().publication!.url, number: 7, isCrossRepository: false, baseRefName: "main", isDraft: false, headRefName: "tars/work", headRefOid: SHA, statusCheckRollup: [{ name: "unit", status: "COMPLETED", conclusion: "SUCCESS" }] };
  const watcher = createTarsPrWatcher({ responsibilities, conversations, now, resolveWorkspace: async () => ({ path: "/tmp/execution", base: "main", repositoryName: "repo" }),
    run: async (_command, args) => args[0] === "api"
      ? { ok: true, code: 0, stdout: JSON.stringify({ data: { repository: { pullRequest: { headRefOid: live.headRefOid, reviewThreads: { nodes: [], totalCount: 0 }, reviews: { nodes: [] } } } } }), stderr: "" }
      : { ok: true, code: 0, stdout: JSON.stringify(live), stderr: "" } });
  const workspace: WorkspaceCleanupRow = { id: "execution", repositoryPath: "/tmp/project", repositoryName: "Project", name: "work", path: "/tmp/execution", branch: "tars/work",
    archived: false, branchOnly: false, readOnly: false, archivedAt: null, lastActive: null, blockers: [], reasons: ["prMerged"], bytes: null, branchDeletable: true };
  const acts: Array<{ args: WorkspaceCleanupActArgs; automatic: boolean | undefined; unattended: boolean | undefined; keepIgnored: boolean | undefined }> = [];
  let otherOpenTasks = 0;
  let lists = 0;
  const ports: TarsMergeArchivePorts = {
    responsibilities: () => responsibilities, conversations: () => conversations, now,
    otherOpenTasks: () => otherOpenTasks,
    archivedWorkspaceIds: () => new Set(workspace.archived ? [workspace.id] : []),
    cleanup: {
      list: async () => { lists++; return { rows: [structuredClone(workspace)], policy: {} as never, recent: [] }; },
      // The runtime's own order: blockers first, then the caller's guard with execution stopped, then the archive.
      act: async (args, automatic, _verify, guard, unattended, keepIgnored) => {
        acts.push({ args, automatic, unattended, keepIgnored });
        const refused = workspace.blockers.join(",") || await guard?.(structuredClone(workspace)) || null;
        if (!refused) { workspace.archived = true; workspace.archivedAt = new Date().toISOString(); }
        return { ok: !refused, workspaceId: args.workspaceId, action: args.action, reason: refused };
      },
    } as TarsMergeArchivePorts["cleanup"],
  };
  const receipts = () => conversations.readBatchRecords().map(record => TarsBatchRecordSchema.parse(record));
  const merge = async () => { live.state = "MERGED"; await watcher.tick(); };
  return { ports, archiver: createTarsMergeArchiver(ports), responsibilities, conversations, create, get, patch, merge, live, watcher, workspace, acts, receipts, now,
    lists: () => lists, advance: (ms: number) => { at += ms; }, openTasks: (count: number) => { otherOpenTasks = count; } };
}

/** The completed card's one line. */
const sentenceOf = (row: TarsResponsibility) => {
  const card = Object.values(buildTarsTray({ responsibilities: [row], attentionItems: [], runs: {}, pendingDecisions: [] }).lanes).flat()[0]!;
  return tarsNextAction(card, { answer: true, report: true }).line;
};

test("an observed merge archives the execution workspace once, never forced, and records a restorable receipt", async () => {
  const f = fixture();
  await f.merge();
  expect(f.get()).toMatchObject({ state: "completed", mergeArchive: { state: "pending", commit: SHA, attempts: 0 } });
  await f.archiver.tick();
  expect(f.acts).toEqual([{ args: { action: "archive", workspaceId: "execution", repositoryPath: "/tmp/project" }, automatic: true, unattended: true, keepIgnored: true }]);
  expect(f.workspace.archived).toBe(true);
  expect(f.get().mergeArchive).toMatchObject({ state: "archived", attempts: 1, reason: null });
  const [receipt] = f.receipts();
  expect(receipt).toMatchObject({ origin: "mergeArchive", state: "applied", action: { kind: "cleanup", scope: { kind: "ids", ids: [f.get().id] }, deleteBranches: false, permanentlyDeleteArchived: false },
    items: [{ responsibilityId: f.get().id, workspaceId: "execution", action: "archive", status: "applied", reason: null }] });
  // Later sweeps read nothing and act on nothing.
  const lists = f.lists();
  await f.archiver.tick(); await f.archiver.tick();
  expect(f.acts).toHaveLength(1);
  expect(f.lists()).toBe(lists);
  expect(f.receipts()).toHaveLength(1);
  expect(describeTarsMergeArchiveNote(f.get())).toBeNull();
});

test("uncommitted changes keep the workspace at once and the completed card says why", async () => {
  await applyAppLocale("en");
  const f = fixture();
  f.workspace.blockers = ["changedFiles", "unpushedCommits"];
  await f.merge(); await f.archiver.tick();
  expect(f.acts).toEqual([]);
  expect(f.workspace.archived).toBe(false);
  expect(f.get().mergeArchive).toMatchObject({ state: "kept", attempts: 1, reason: "changedFiles,unpushedCommits" });
  expect(f.receipts()).toEqual([]);
  // The card's line says the workspace was kept and why; its detail adds where to archive it by hand.
  expect(sentenceOf(f.get())).toBe("Done: PR merged — the workspace was kept: Changed files, Unpushed commits");
  expect(describeTarsMergeArchiveNote(f.get())).toBe("Merged. The workspace was kept: Changed files, Unpushed commits. Use Clean up finished work to archive it.");
  await applyAppLocale("ko");
  expect(sentenceOf(f.get())).toBe("끝남: PR 병합됨 — 워크스페이스 보관 안 함: 변경된 파일, 푸시하지 않은 커밋");
  expect(describeTarsMergeArchiveNote(f.get())).toBe("병합되었습니다. 워크스페이스는 보관하지 않았습니다: 변경된 파일, 푸시하지 않은 커밋. 보관하려면 끝난 일 정리를 사용하세요.");
  await applyAppLocale("en");
  // Nothing is tried again, and the note goes once the user archived the workspace themselves.
  f.workspace.blockers = [];
  f.advance(24 * 3600_000); await f.archiver.tick();
  expect(f.acts).toEqual([]);
  f.workspace.archived = true;
  await f.archiver.tick();
  expect(f.get().mergeArchive?.state).toBe("closed");
  expect(sentenceOf(f.get())).toBe("Done: PR #7 merged");
});

test("a pending question, an open terminal and an unknown refusal keep the workspace without a retry", async () => {
  await applyAppLocale("en");
  for (const [blocker, text] of [["attention", "Needs you"], ["terminalOpen", "A terminal is running"], ["somethingNew", "A safety check did not pass"]] as const) {
    const f = fixture();
    f.workspace.blockers = [blocker];
    await f.merge(); await f.archiver.tick();
    expect(f.get().mergeArchive).toMatchObject({ state: "kept", reason: blocker });
    expect(describeTarsMergeArchiveNote(f.get())).toBe(`Merged. The workspace was kept: ${text}. Use Clean up finished work to archive it.`);
    expect(f.acts).toEqual([]);
  }
});

test("the workspace a request was made from is never archived", async () => {
  await applyAppLocale("en");
  // The work ran in the workspace it was asked from.
  const own = fixture({ sourceWorkspaceId: "execution" });
  await own.merge(); await own.archiver.tick();
  expect(own.acts).toEqual([]);
  expect(own.get().mergeArchive).toMatchObject({ state: "kept", reason: "requesterWorkspace" });
  expect(describeTarsMergeArchiveNote(own.get())).toBe("Merged. The workspace was kept: A request was made from this workspace. Use Clean up finished work to archive it.");
  // Another request, ended or not, was made from the execution workspace.
  const other = fixture();
  const asked = other.create("asked-from-execution", "execution");
  other.patch({ state: "cancelled" }, asked.id);
  await other.merge(); await other.archiver.tick();
  expect(other.acts).toEqual([]);
  expect(other.get().mergeArchive).toMatchObject({ state: "kept", reason: "requesterWorkspace" });
});

test("other active work in the workspace holds it; it is archived once that work ended", async () => {
  const f = fixture();
  const sharing = f.create("sharing");
  f.patch({ state: "paused", executionWorkspaceId: "execution" }, sharing.id);
  await f.merge(); await f.archiver.tick();
  expect(f.acts).toEqual([]);
  expect(f.get().mergeArchive).toMatchObject({ state: "pending", attempts: 1, reason: "sharedWithActiveWork" });
  // Not before its next try.
  await f.archiver.tick();
  expect(f.lists()).toBe(1);
  f.patch({ state: "cancelled" }, sharing.id);
  f.advance(TARS_MERGE_ARCHIVE_RETRY_MS[0]); await f.archiver.tick();
  expect(f.acts).toHaveLength(1);
  expect(f.get().mergeArchive?.state).toBe("archived");
});

test("another open task of the user in the workspace keeps it", async () => {
  await applyAppLocale("en");
  const f = fixture();
  f.openTasks(1);
  await f.merge(); await f.archiver.tick();
  expect(f.acts).toEqual([]);
  expect(f.get().mergeArchive).toMatchObject({ state: "kept", reason: "otherOpenTask" });
  expect(describeTarsMergeArchiveNote(f.get())).toBe("Merged. The workspace was kept: Another task is open in it. Use Clean up finished work to archive it.");
});

test("a task opened or work started while the archive waited refuses it at the last check", async () => {
  const f = fixture();
  await f.merge();
  const act = f.ports.cleanup.act;
  f.ports.cleanup.act = async (...args) => { f.openTasks(1); return act(...args); };
  await f.archiver.tick();
  expect(f.acts).toHaveLength(1);
  expect(f.workspace.archived).toBe(false);
  expect(f.get().mergeArchive).toMatchObject({ state: "kept", reason: "otherOpenTask" });
});

test("with the setting off nothing is archived and nothing is said, also when it is turned off while the archive waits", async () => {
  const off = fixture();
  off.conversations.configure({ ...SETTINGS, archiveMergedWorkspaces: false });
  await off.merge(); await off.archiver.tick();
  expect(off.acts).toEqual([]);
  expect(off.lists()).toBe(0);
  expect(off.get().mergeArchive?.state).toBe("closed");
  expect(describeTarsMergeArchiveNote(off.get())).toBeNull();
  // Turning it on again later does not archive work that completed while it was off.
  off.conversations.configure({ ...SETTINGS, archiveMergedWorkspaces: true });
  await off.archiver.tick();
  expect(off.acts).toEqual([]);

  const during = fixture();
  await during.merge();
  const act = during.ports.cleanup.act;
  during.ports.cleanup.act = async (...args) => { during.conversations.configure({ ...SETTINGS, archiveMergedWorkspaces: false }); return act(...args); };
  await during.archiver.tick();
  expect(during.workspace.archived).toBe(false);
  expect(during.get().mergeArchive?.state).toBe("closed");
  expect(during.receipts()).toEqual([]);
});

test("work that completed without an observed merge is never archived", async () => {
  // A pull request goal completes when the pull request opens; while that pull request stays open nothing is archived.
  const opened = fixture({ completionGoal: "pullRequest" });
  opened.patch({ state: "completed" });
  await opened.watcher.tick();
  expect(opened.get()).toMatchObject({ state: "completed", publication: { watch: { stopped: null } } });
  expect(opened.get().mergeArchive).toBeUndefined();
  // Accepted by the user while the pull request is open, then closed without a merge.
  const accepted = fixture();
  accepted.patch({ state: "completed", completionConfirmedAt: accepted.now() });
  accepted.live.state = "CLOSED"; await accepted.watcher.tick();
  expect(accepted.get().mergeArchive).toBeUndefined();
  // Finished by the user in the task, with no pull request of Tars's.
  const finished = fixture();
  finished.patch({ state: "completed", detail: "You finished this work in its task. Tars did not verify it.", detailCode: "finishedByUser", publication: undefined });
  for (const f of [opened, accepted, finished]) {
    await f.archiver.tick();
    expect(f.acts).toEqual([]);
    expect(f.lists()).toBe(0);
    expect(f.workspace.archived).toBe(false);
  }
});

test("a pull request goal's workspace is archived when its pull request later merges, under the same rules and with the same receipt", async () => {
  const f = fixture({ completionGoal: "pullRequest" });
  f.patch({ state: "completed" });
  await f.merge();
  expect(f.get()).toMatchObject({ state: "completed", mergeArchive: { state: "pending", commit: SHA, attempts: 0 } });
  await f.archiver.tick();
  expect(f.acts).toEqual([{ args: { action: "archive", workspaceId: "execution", repositoryPath: "/tmp/project" }, automatic: true, unattended: true, keepIgnored: true }]);
  expect(f.get().mergeArchive).toMatchObject({ state: "archived", attempts: 1, reason: null });
  expect(f.receipts()).toMatchObject([{ origin: "mergeArchive", state: "applied", items: [{ responsibilityId: f.get().id, workspaceId: "execution", action: "archive", status: "applied" }] }]);
  // A later read of the same merged pull request starts nothing again.
  f.advance(3_600_000); await f.watcher.tick(); await f.archiver.tick();
  expect(f.acts).toHaveLength(1);
  // A blocker keeps the workspace and says why, as for a merge goal.
  const kept = fixture({ completionGoal: "pullRequest" });
  kept.patch({ state: "completed" }); kept.workspace.blockers = ["changedFiles"];
  await kept.merge(); await kept.archiver.tick();
  expect(kept.get().mergeArchive).toMatchObject({ state: "kept", reason: "changedFiles" });
  expect(kept.workspace.archived).toBe(false);
  // The requester's own workspace is never Tars's to archive.
  const own = fixture({ completionGoal: "pullRequest", sourceWorkspaceId: "execution" });
  own.patch({ state: "completed" });
  await own.merge(); await own.archiver.tick();
  expect(own.get().mergeArchive).toMatchObject({ state: "kept", reason: "requesterWorkspace" });
  // The setting off closes the record without a read.
  const off = fixture({ completionGoal: "pullRequest" });
  off.patch({ state: "completed" }); off.conversations.configure({ ...SETTINGS, archiveMergedWorkspaces: false });
  await off.merge(); await off.archiver.tick();
  expect(off.get().mergeArchive?.state).toBe("closed");
  expect(off.acts).toEqual([]);
  // What the setting saves is what the archiver reads.
  expect(off.conversations.getSettings()?.archiveMergedWorkspaces).toBe(false);
  off.conversations.configure({ ...SETTINGS, archiveMergedWorkspaces: true });
  expect(off.conversations.getSettings()?.archiveMergedWorkspaces).toBe(true);
});

test.each(["merge", "pullRequest"] as const)("a %s goal needs attention when its PR merges a different commit", async (completionGoal) => {
  const f = fixture({ completionGoal });
  const state = completionGoal === "pullRequest" ? "completed" : "resultReady";
  if (state === "completed") f.patch({ state });
  f.live.headRefOid = "b".repeat(40);
  await f.merge();
  expect(f.get()).toMatchObject({ state, publication: { watch: { stopped: "mergedDifferentHead" } } });
  expect(f.get().mergeArchive).toBeUndefined();
  const { lanes } = buildTarsTray({ responsibilities: [f.get()], attentionItems: [], runs: {}, pendingDecisions: [] });
  expect(lanes.needsYou).toHaveLength(1);
  expect(tarsNextAction(lanes.needsYou[0]!, { answer: true, report: true })).toMatchObject({
    line: "You: review the PR — it merged a different commit",
    primary: { kind: "openPullRequest", number: 7 },
  });
  await f.archiver.tick();
  expect(f.acts).toEqual([]);
});

test("a saved archive with evidence that the PR merged a different commit is closed", async () => {
  const f = fixture();
  await f.merge();
  const publication = f.get().publication!;
  f.patch({ publication: { ...publication, checks: { ...publication.checks!, headSha: "b".repeat(40) } } });
  await f.archiver.tick();
  expect(f.acts).toEqual([]);
  expect(f.get().mergeArchive?.state).toBe("closed");
});

test("a restart between completion and archive archives exactly once", async () => {
  // Stopped before the first sweep: the next host's archiver reads the saved record.
  const before = fixture();
  await before.merge();
  await createTarsMergeArchiver(before.ports).tick();
  await createTarsMergeArchiver(before.ports).tick();
  expect(before.acts).toHaveLength(1);
  expect(before.receipts()).toHaveLength(1);

  // Stopped after the archive was made but before it was recorded: the next host only records it.
  const during = fixture();
  await during.merge();
  const act = during.ports.cleanup.act;
  // The stopped host's sweep never gets the archive's result.
  void createTarsMergeArchiver({ ...during.ports, cleanup: { ...during.ports.cleanup, act: async (...args) => { await act(...args); return new Promise<never>(() => {}); } } }).tick();
  await Bun.sleep(20);
  expect(during.workspace.archived).toBe(true);
  expect(during.get().mergeArchive).toMatchObject({ state: "pending", attempts: 1 });
  expect(during.receipts()).toEqual([]);
  await createTarsMergeArchiver(during.ports).tick();
  await createTarsMergeArchiver(during.ports).tick();
  expect(during.acts).toHaveLength(1);
  expect(during.get().mergeArchive?.state).toBe("archived");
  expect(during.receipts()).toHaveLength(1);

  // A workspace someone else archived before the first try is theirs: no receipt, no note.
  const theirs = fixture();
  await theirs.merge();
  theirs.workspace.archived = true; theirs.workspace.archivedAt = new Date(Date.now() - 60_000).toISOString();
  await theirs.archiver.tick();
  expect(theirs.acts).toEqual([]);
  expect(theirs.get().mergeArchive?.state).toBe("closed");
  expect(theirs.receipts()).toEqual([]);
});

test("a blocker that can pass is retried a bounded number of times, then the workspace is kept with a note", async () => {
  await applyAppLocale("en");
  const f = fixture();
  f.workspace.blockers = ["runningTurn"];
  await f.merge();
  for (let attempt = 1; attempt < TARS_MERGE_ARCHIVE_MAX_ATTEMPTS; attempt++) {
    await f.archiver.tick();
    expect(f.get().mergeArchive).toMatchObject({ state: "pending", attempts: attempt, reason: "runningTurn" });
    // Sweeps before the next try read nothing.
    await f.archiver.tick();
    expect(f.lists()).toBe(attempt);
    f.advance(TARS_MERGE_ARCHIVE_RETRY_MS[attempt - 1]!);
  }
  await f.archiver.tick();
  expect(f.get().mergeArchive).toMatchObject({ state: "kept", attempts: TARS_MERGE_ARCHIVE_MAX_ATTEMPTS, reason: "runningTurn" });
  expect(describeTarsMergeArchiveNote(f.get())).toBe("Merged. The workspace was kept: A turn is running. Use Clean up finished work to archive it.");
  f.workspace.blockers = [];
  f.advance(24 * 3600_000); await f.archiver.tick();
  expect(f.acts).toEqual([]);
  expect(f.lists()).toBe(TARS_MERGE_ARCHIVE_MAX_ATTEMPTS);

  // A turn that wound down by the second try: archived then.
  const passing = fixture();
  passing.workspace.blockers = ["runningTurn"];
  await passing.merge(); await passing.archiver.tick();
  passing.workspace.blockers = [];
  passing.advance(TARS_MERGE_ARCHIVE_RETRY_MS[0]); await passing.archiver.tick();
  expect(passing.get().mergeArchive).toMatchObject({ state: "archived", attempts: 2 });
  expect(passing.receipts()).toHaveLength(1);
});

test("work that moved on, a moved checkout and a missing workspace are left alone", async () => {
  // A follow-up resumed the work before the archive ran.
  const resumed = fixture();
  await resumed.merge();
  resumed.patch({ state: "running", agentRunId: "next-run" });
  await resumed.archiver.tick();
  expect(resumed.acts).toEqual([]);
  expect(resumed.get().mergeArchive?.state).toBe("closed");
  // The checkout is on another branch than the one that merged.
  const moved = fixture();
  moved.workspace.branch = "something-else";
  await moved.merge(); await moved.archiver.tick();
  expect(moved.acts).toEqual([]);
  expect(moved.get().mergeArchive).toMatchObject({ state: "kept", reason: "ownershipChanged" });
  // Only the branch is left.
  const gone = fixture();
  gone.workspace.branchOnly = true;
  await gone.merge(); await gone.archiver.tick();
  expect(gone.acts).toEqual([]);
  expect(gone.get().mergeArchive?.state).toBe("closed");
});

test("every call into the cleanup runtime is an unforced archive: nothing is deleted", async () => {
  const f = fixture();
  await f.merge(); await f.archiver.tick();
  const blocked = fixture();
  blocked.workspace.blockers = ["runningTurn"];
  await blocked.merge(); await blocked.archiver.tick();
  for (const { args, automatic } of [...f.acts, ...blocked.acts]) {
    expect(args.action).toBe("archive");
    expect(automatic).toBe(true);
    expect(args).not.toHaveProperty("force");
    expect(args).not.toHaveProperty("deleteBranch");
    expect(args).not.toHaveProperty("forceDeleteBranch");
  }
  expect(f.acts).toHaveLength(1);
});

test.each([true, false])("a completed PR goal merged after expiry uses the same guarded archive (dirty=%s)", async dirty => {
  const f = fixture({ completionGoal: "pullRequest" });
  f.patch({ state: "completed" });
  if (dirty) f.workspace.blockers = ["changedFiles"];
  await f.watcher.tick(); f.advance(TARS_PR_WATCH_MS); await f.watcher.tick();
  await f.merge();
  expect(f.get().mergeArchive).toBeUndefined();
  f.advance(TARS_PR_EXPIRED_RECHECK_MS[0]);
  await f.watcher.tick(); await f.archiver.tick(); await f.archiver.tick();
  expect(f.get().mergeArchive?.state).toBe(dirty ? "kept" : "archived");
  expect(f.acts).toHaveLength(dirty ? 0 : 1);
  expect(f.receipts()).toHaveLength(dirty ? 0 : 1);
});
