import { filterTarsConversationView, tarsClearKeeps } from "../src/lib/tars/clear-view";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { createTarsPublisher, type TarsCommandResult, type TarsPublishPorts, type TarsPublishRunner } from "../electron/host-service/tars-publish";
import { applyTarsDecision, type TarsDecisionPorts } from "../electron/host-service/tars-decisions";
import { tarsFollowUpRefusal } from "../electron/host-service/tars-follow-up-admission";
import { parseTarsDecisionOutput } from "../electron/main/tars-planner";
import { TarsConversationStore, TarsStorageBusyError } from "../electron/persistence/tars-conversation-store";
import { TarsStore } from "../electron/persistence/tars-store";
import type { TarsDecisionAction, TarsMessageOrigin } from "../src/lib/tars/conversation";
import { CreateTarsResponsibilityInputSchema, type TarsResponsibility } from "../src/lib/tars/types";
import {
  TarsPublishInputSchema, parseTarsCommitSubject, tarsDefaultCommitSubject, tarsPublishProposalRequestId, tarsPullRequestNumber, withTarsCommitType,
} from "../src/lib/tars/publication";
import { buildTarsPublicationBody, tarsBaseChangeNote } from "../src/lib/tars/publication-body";
import { projectTarsPublishProposals } from "../src/lib/tars/publish-model";
import { buildTarsOutputs } from "../src/lib/tars/outputs-model";
import { collectTarsAttention } from "../src/lib/tars/attention";
import { tarsLaneOf } from "../src/lib/tars/next-step";
import { tarsPublicationSettledByMerge } from "../src/lib/tars/publication";

const NOW = "2026-11-05T00:00:00.000Z";
const HEAD = "feat/checkout-saved-card-3fa9c1";
const SHA = "f00ba12f00ba12f00ba12f00ba12f00ba12f00ba";
const BASE_SHA = "a".repeat(40);
const URL = "https://github.com/example/web/pull/12";
const databases: Database[] = [];
afterEach(() => { for (const database of databases.splice(0)) database.close(); });

/** A scripted stand-in for git and gh in the execution workspace; it records every argument array. */
function fakeRepository() {
  const state = {
    branch: HEAD, dirty: [] as string[], ahead: 1, remote: true as boolean,
    remoteBases: new Set(["main"]), defaultBranch: "main" as string | null, remoteReadable: true,
    advertisedBase: BASE_SHA, extraRemoteRefs: [] as string[], comparisonCommit: BASE_SHA as string | null, sshAlias: false,
    gh: "ok" as "ok" | "missing" | "signedOut" | "notGitHub", existing: null as { url: string; number: number; baseRefName: string; headRefOid: string } | null,
    fail: { commit: 0, push: 0, create: 0, comment: 0 }, sha: SHA,
    commits: new Set<string>([SHA]),
    /** GitHub moves an open PR's head to a pushed commit asynchronously: this many reads after a push still show the old one. */
    staleReads: 0, pushed: null as string | null,
  };
  const calls: Array<[string, string[]]> = [];
  const ok = (stdout = ""): TarsCommandResult => ({ ok: true, code: 0, stdout, stderr: "" });
  const no = (stderr: string): TarsCommandResult => ({ ok: false, code: 1, stdout: "", stderr });
  const run: TarsPublishRunner = async (command, args) => {
    calls.push([command, [...args]]);
    const line = args.join(" ");
    if (command === "ssh") return state.sshAlias && line === "-G -l git -- github-work" ? ok("hostname github.com\n") : no("");
    if (command === "gh") {
      if (state.gh === "missing") return no("spawn gh ENOENT");
      if (state.gh === "signedOut") return no("You are not logged into any GitHub hosts. Run gh auth login to authenticate.");
      if (args[0] === "repo" && state.sshAlias && args[2] === "github-work/example/web") return no("unknown host");
      if (args[0] === "repo") return state.gh === "notGitHub" ? no("none of the git remotes configured for this repository point to a known GitHub host")
        : ok(JSON.stringify({ nameWithOwner: "example/web", url: "https://github.com/example/web" }));
      if (args[0] === "pr" && (args[1] === "view" || args[1] === "list") && state.existing && state.pushed && state.existing.headRefOid !== state.pushed) {
        if (state.staleReads > 0) state.staleReads--;
        else state.existing = { ...state.existing, headRefOid: state.pushed };
      }
      if (args[0] === "pr" && args[1] === "view") return ok(JSON.stringify({ state: state.existing ? "OPEN" : "CLOSED", isCrossRepository: false, headRefName: state.branch, ...state.existing }));
      if (args[0] === "pr" && args[1] === "list") return ok(JSON.stringify(state.existing ? [{ state: "OPEN", isCrossRepository: false, headRefName: state.branch, ...state.existing }] : []));
      if (args[0] === "pr" && args[1] === "create") {
        if (state.fail.create > 0) { state.fail.create--; return no("GraphQL: was submitted too quickly"); }
        // GitHub allows one open pull request per head and base.
        const base = args.find((arg) => arg.startsWith("--base="))!.slice(7);
        if (state.existing?.baseRefName === base) return no(`a pull request for branch "${HEAD}" into branch "${base}" already exists:\n${state.existing.url}`);
        state.existing = { url: URL, number: 12, baseRefName: args.find((arg) => arg.startsWith("--base="))!.slice(7), headRefOid: state.sha };
        return ok(`Creating pull request for ${HEAD} into main in example/web\n\n${URL}\n`);
      }
      if (args[0] === "pr" && args[1] === "comment") {
        if (state.fail.comment > 0) { state.fail.comment--; return no("GraphQL: could not add the comment"); }
        return ok(`${URL}#issuecomment-1\n`);
      }
      return no(`unexpected gh ${line}`);
    }
    if (line === "rev-parse --abbrev-ref HEAD") return ok(`${state.branch}\n`);
    if (line === "status --porcelain=v1 -z --untracked-files=all") return ok(state.dirty.map((entry) => `${entry}\0`).join(""));
    if (line === `rev-parse --verify --quiet ${state.advertisedBase}`) return ok(`${state.advertisedBase}\n`);
    if (line === `rev-parse --verify --quiet --end-of-options ${BASE_SHA}^{commit}` ||
      line === "rev-parse --verify --quiet --end-of-options refs/remotes/origin/main^{commit}")
      return state.comparisonCommit ? ok(`${state.comparisonCommit}\n`) : no("");
    if (line === `rev-list --count ${BASE_SHA}..HEAD` || line === "rev-list --count refs/remotes/origin/main..HEAD") return ok(`${state.ahead}\n`);
    if (line === `diff --name-only -z ${BASE_SHA}...HEAD` || line === "diff --name-only -z refs/remotes/origin/main...HEAD") return ok(state.ahead ? "src/checkout/cards.ts\0src/checkout/cards.test.ts\0" : "");
    if (args[0] === "ls-remote") {
      if (!state.remote || !state.remoteReadable) return no("fatal: unable to access remote");
      // A remote whose HEAD is detached advertises its commit without naming a default branch.
      const lines = [...(state.defaultBranch ? [`ref: refs/heads/${state.defaultBranch}\tHEAD`] : []), `${state.advertisedBase}\tHEAD`, ...state.extraRemoteRefs];
      for (const ref of args.slice(5)) {
        const branch = ref.slice("refs/heads/".length);
        const commit = state.remoteBases.has(branch) ? state.advertisedBase : branch === state.branch ? state.pushed : null;
        if (commit) lines.push(`${commit}\t${ref}`);
      }
      return ok(lines.join("\n") + "\n");
    }
    if (line === "remote get-url origin") return state.remote ? ok(`git@${state.sshAlias ? "github-work" : "github.com"}:example/web.git\n`) : no("error: No such remote 'origin'");
    if (line === "add -A") return ok();
    if (args[0] === "commit") {
      if (state.fail.commit > 0) { state.fail.commit--; return no("pre-commit hook failed"); }
      state.dirty = []; state.ahead += 1; state.sha = SHA; state.commits.add(SHA);
      return ok("[feat/checkout 1234567] feat: commit");
    }
    if (line === "rev-parse HEAD") return ok(`${state.sha}\n`);
    if (line.startsWith("rev-parse --verify --quiet --end-of-options ")) {
      const rev = args.at(-1)!.replace(/\^\{commit\}$/, "");
      return state.commits.has(rev) ? ok(`${rev}\n`) : no("");
    }
    if (args[0] === "push") {
      if (state.fail.push > 0) { state.fail.push--; return no("fatal: unable to access remote"); }
      state.pushed = args.at(-1)!.split(":")[0]!;
      return ok();
    }
    return no(`unexpected git ${line}`);
  };
  return { state, calls, run, commands: (name: string) => calls.filter(([command, args]) => command === "git" ? args[0] === name : `${args[0]} ${args[1]}` === name) };
}

function fixture(options: { workspace?: boolean; base?: string; databasePath?: string } = {}) {
  const database = new Database(options.databasePath ?? ":memory:"); databases.push(database);
  const responsibilities = new TarsStore(database);
  const conversations = new TarsConversationStore(database);
  const repo = fakeRepository();
  let clock = 0;
  const now = () => new Date(Date.parse(NOW) + (clock++) * 1_000).toISOString();
  const ports: TarsPublishPorts = {
    conversations, responsibilities, run: repo.run, now, wait: async () => {},
    readRevision: async () => ({ status: "known", revision: repo.state.sha }),
    resolveWorkspace: async () => options.workspace === false ? null : { path: "/tmp/exec-checkout", base: options.base ?? "main", repositoryName: "web" },
    readReport: async () => ({ state: "frozen", publicationRevision: { status: "known", revision: SHA }, frozenAt: NOW, finalRevision: "f00ba12", outcome: "completed",
      criteria: [{ text: "Checkout shows the saved card first.", required: true, status: "met", source: { kind: "check", stageTitle: "Verify", name: "test", exitCode: 0, revision: "f00ba12", freshness: "current" } },
        { text: "The checkout tests pass.", required: true, status: "unmet", source: { kind: "none" } }],
      evidenceGroups: [{ stageId: "verify", stageTitle: "Verify", evidence: [{ evidence: { label: "bun test passed", kind: "check", command: "bun test", source: "stave", outcome: "succeeded", freshness: "current" },
        source: "stave", verified: true, stageTitle: "Verify", revision: "f00ba12", freshness: "current" }] }] }),
  };
  const publisher = createTarsPublisher(ports);
  /** Completed, verified work with an execution workspace, unless the patch says otherwise. */
  const completed = (patch: Partial<Pick<TarsResponsibility, "state" | "detail" | "detailCode" | "executionWorkspaceId" | "completionGoal" | "resultVerifiedRunId" | "mergedBase">> = {}) => {
    const created = responsibilities.create({ completionGoal: patch.completionGoal ?? "implementation", requestId: `work-${clock++}`, title: "Show the saved card first at checkout", instruction: "Do the work.",
      acceptanceCriteria: ["Checkout shows the saved card first."], workspaceId: "source", repositoryPath: "/tmp/web", providerId: "codex", branchName: HEAD }, NOW);
    const { completionGoal: _goal, ...change } = patch;
    return responsibilities.patch(created.id, created.revision, { state: "completed", detail: null, taskId: `tars-${created.id}`,
      executionWorkspaceId: "exec-checkout", agentRunId: `run-${created.id}`, ...change }, NOW);
  };
  const confirm = (row: TarsResponsibility, patch: Partial<{ requestId: string; expectedRevision: number; expectedBase: string; commitMessage: string; title: string }> = {}) =>
    publisher.publish({ requestId: patch.requestId ?? `publish-click:${clock++}`, responsibilityId: row.id, expectedRevision: patch.expectedRevision ?? row.revision,
      ...(patch.expectedBase ? { expectedBase: patch.expectedBase } : {}),
      commitMessage: patch.commitMessage ?? "feat: show the saved card first at checkout", title: patch.title ?? "feat: show the saved card first at checkout", source: "click" });
  return { database, responsibilities, conversations, repo, publisher, completed, confirm, ports, now };
}

describe("Tars goal publication boundary", () => {
  test("a PR goal stays open through failed publishing and completes only after the observed PR result", async () => {
    const f = fixture();
    let row = f.completed({ state: "resultReady", completionGoal: "pullRequest" });
    row = f.responsibilities.patch(row.id, row.revision, { resultVerifiedRunId: row.agentRunId }, NOW);
    expect((await f.publisher.preview({ responsibilityId: row.id })).reason).toBeNull();
    expect(f.repo.commands("commit")).toHaveLength(0);
    f.repo.state.fail.create = 1;
    expect((await f.confirm(row)).record.status).toBe("rejected");
    row = f.responsibilities.get(row.id)!;
    expect(row.state).toBe("resultReady");
    expect(row.publication?.state).toBe("failed");
    expect((await f.confirm(row)).record.status).toBe("applied");
    const done = f.responsibilities.get(row.id)!;
    expect(done).toMatchObject({ state: "completed", publication: { state: "opened", agentRunId: row.agentRunId, url: URL } });
    expect(done.taskId).toBe(row.taskId);
    expect(done.executionWorkspaceId).toBe(row.executionWorkspaceId);
    expect(f.repo.commands("commit")).toHaveLength(0);
  });

  test("publishing a merge goal records a PR without claiming CI or merge", async () => {
    const f = fixture();
    let row = f.completed({ state: "resultReady", completionGoal: "merge" });
    row = f.responsibilities.patch(row.id, row.revision, { resultVerifiedRunId: row.agentRunId }, NOW);
    expect((await f.confirm(row)).record.status).toBe("applied");
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "resultReady", publication: { state: "opened", url: URL } });
  });

  test("a PR goal's result Stave could not verify publishes as a draft whose body says so", async () => {
    const f = fixture();
    let row = f.completed({ state: "resultReady", completionGoal: "pullRequest" });
    // What the runtime saves when the run reported the work complete without a Stave check or a passed review.
    row = f.responsibilities.patch(row.id, row.revision, { resultVerifiedRunId: null, resultUnverifiedRunId: row.agentRunId }, NOW);
    expect((await f.publisher.preview({ responsibilityId: row.id })).reason).toBeNull();
    expect((await f.publisher.preview({ responsibilityId: row.id })).body).toContain("**Not verified by Stave.**");
    expect((await f.confirm(row)).record.status).toBe("applied");
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "completed", publication: { state: "opened", agentRunId: row.agentRunId, url: URL } });
    const created = f.repo.calls.find(([command, args]) => command === "gh" && args[0] === "pr" && args[1] === "create")!;
    expect(created[1]).toContain("--draft");
    expect(created[1].join("\n")).toContain("**Not verified by Stave.** The agent reported this work complete, but no check Stave ran and no independent review passed on the final revision.");
    // A verified result's body carries no such note.
    const verified = fixture();
    let other = verified.completed({ state: "resultReady", completionGoal: "pullRequest" });
    other = verified.responsibilities.patch(other.id, other.revision, { resultVerifiedRunId: other.agentRunId }, NOW);
    expect((await verified.publisher.preview({ responsibilityId: other.id })).body).not.toContain("Not verified by Stave");
  });

  test("an unverified result recorded for an earlier run never publishes the current one", async () => {
    const f = fixture(); let row = f.completed({ state: "resultReady", completionGoal: "pullRequest" });
    row = f.responsibilities.patch(row.id, row.revision, { resultUnverifiedRunId: "earlier-run" }, NOW);
    expect((await f.confirm(row)).record).toMatchObject({ status: "rejected", reason: "notVerified" });
    expect(f.repo.commands("push")).toHaveLength(0);
  });

  test("a restored execution without current verification cannot publish", async () => {
    const f = fixture(); const row = f.completed({ state: "resultReady", completionGoal: "pullRequest" });
    expect((await f.confirm(row)).record).toMatchObject({ status: "rejected", reason: "notVerified" });
    expect(f.repo.commands("commit")).toHaveLength(0);
  });
});

describe("Tars publish pins what it confirmed", () => {
  test("a retried push refuses when the branch moved after verification", async () => {
    const f = fixture(); const row = f.completed();
    f.repo.state.fail.push = 1;
    expect((await f.confirm(row)).record).toMatchObject({ status: "rejected" });
    expect(f.responsibilities.get(row.id)?.publication).toMatchObject({ state: "failed", failedStep: "push", commit: SHA });
    // Someone commits on the work's branch before the retry.
    const moved = "2222222222222222222222222222222222222222";
    f.repo.state.sha = moved; f.repo.state.commits.add(moved);
    const retried = f.responsibilities.get(row.id)!;
    expect((await f.confirm(retried)).record).toMatchObject({ status: "rejected", reason: "notVerified" });
    const pushes = f.repo.commands("push").map(([, args]) => args);
    expect(pushes.at(-1)).toEqual(["push", "origin", `${SHA}:refs/heads/${HEAD}`]);
    expect(pushes.flat().join(" ")).not.toContain(moved);
  });

  test("a retry refuses a changed base branch before creating the PR", async () => {
    const location = { base: "main" };
    const f = fixture(location);
    f.repo.state.fail.create = 1;
    const row = f.completed();
    await f.confirm(row);
    location.base = "other";
    const retry = await f.confirm(f.responsibilities.get(row.id)!);
    expect(retry.record).toMatchObject({ status: "rejected", reason: "wrongBranch" });
    expect(f.repo.commands("push")).toHaveLength(1);
    expect(f.repo.commands("pr create")).toHaveLength(1);
  });

  test("a failed PR retries against the remote default after its original base disappears, without asking", async () => {
    const f = fixture({ base: "int970" });
    f.repo.state.remoteBases.add("int970");
    f.repo.state.fail.create = 1;
    const row = f.completed();
    await f.confirm(row);
    expect(f.responsibilities.get(row.id)?.publication).toMatchObject({ base: "int970", failedStep: "pr", commit: SHA });
    f.repo.state.remoteBases.delete("int970");
    const retryRow = f.responsibilities.get(row.id)!;
    expect(await f.publisher.preview({ responsibilityId: row.id })).toMatchObject({ base: "main", sourceBase: "int970", reason: null });
    // The retry names no base, as an automatic one does: the missing base is replaced, not reported as stale.
    expect((await f.confirm(retryRow)).record).toMatchObject({ status: "applied", url: URL, base: "main", sourceBase: "int970" });
    expect(f.repo.commands("push")).toHaveLength(1);
    expect(f.repo.commands("pr create")).toHaveLength(2);
    expect(f.repo.commands("pr create").at(-1)?.[1]).toContain("--base=main");
    expect(f.responsibilities.get(row.id)?.publication).toMatchObject({ state: "opened", base: "main", sourceBase: "int970" });
  });

  test("a publish confirmed for a base that is missing on origin opens against the remote default and records the change", async () => {
    const f = fixture({ base: "int970" });
    const row = f.completed();
    // The card showed int970, or the confirmation named no base: neither is asked again.
    const result = await f.confirm(row, { expectedBase: "int970" });
    expect(result.record).toMatchObject({ status: "applied", url: URL, source: "click", base: "main", sourceBase: "int970" });
    expect(f.repo.commands("pr create")).toHaveLength(1);
    const args = f.repo.commands("pr create")[0]![1];
    expect(args).toContain("--base=main");
    const note = "Opened against main, the remote default branch, because the intended base int970 was not found on the remote.";
    expect(tarsBaseChangeNote({ base: "main", sourceBase: "int970" })).toBe(note);
    expect(args.find((arg) => arg.startsWith("--body="))).toContain(note);
    expect(f.responsibilities.get(row.id)?.publication).toMatchObject({ state: "opened", base: "main", sourceBase: "int970" });
    expect(f.conversations.getPublish(result.record.requestId)).toMatchObject({ base: "main", sourceBase: "int970" });
    const other = f.completed();
    f.repo.state.existing = null;
    expect((await f.confirm(other)).record).toMatchObject({ status: "applied", base: "main", sourceBase: "int970" });
  });

  test("a base that exists on origin is used as it is and the pull request says nothing about a change", async () => {
    const f = fixture({ base: "int970" });
    f.repo.state.remoteBases.add("int970");
    const row = f.completed();
    const result = await f.confirm(row);
    expect(result.record).toMatchObject({ status: "applied", base: "int970" });
    expect(result.record.sourceBase).toBeUndefined();
    const args = f.repo.commands("pr create")[0]![1];
    expect(args).toContain("--base=int970");
    expect(args.find((arg) => arg.startsWith("--body="))).not.toContain("remote default branch");
    expect(f.responsibilities.get(row.id)?.publication?.sourceBase).toBeUndefined();
  });

  test("real staleness is still refused: a moved revision, or a base that came back after the card was shown", async () => {
    const f = fixture({ base: "int970" });
    const row = f.completed();
    expect((await f.confirm(row, { expectedRevision: row.revision + 1 })).record).toMatchObject({ status: "rejected", reason: "stale" });
    expect(await f.publisher.preview({ responsibilityId: row.id })).toMatchObject({ base: "main", sourceBase: "int970" });
    // The card offered main; int970 is on origin again, so what the user saw is no longer what would be published.
    f.repo.state.remoteBases.add("int970");
    expect((await f.confirm(row, { expectedBase: "main" })).record).toMatchObject({ status: "rejected", reason: "stale" });
    expect((await f.confirm(row, { expectedBase: "other" })).record).toMatchObject({ status: "rejected", reason: "stale" });
    expect(f.repo.commands("push")).toHaveLength(0);
    expect(f.repo.commands("pr create")).toHaveLength(0);
  });

  test("a file consumer publishes only to its verified branch even when the source or remote default differs", async () => {
    const f = fixture({ base: "main" });
    const row = f.completed({ mergedBase: { branch: "release", commit: SHA, inputs: "a".repeat(64) } });
    f.repo.state.remoteBases.add("release");
    expect(await f.publisher.preview({ responsibilityId: row.id })).toMatchObject({ base: "release" });
    f.repo.state.remoteBases.delete("release");
    expect((await f.confirm(row)).record).toMatchObject({ status: "rejected", reason: "baseUnavailable" });
    expect(f.repo.commands("push")).toHaveLength(0);
    expect(f.repo.commands("pr create")).toHaveLength(0);
  });

  test("a missing base is not replaced when origin names no default branch, or names the work's own branch", async () => {
    for (const defaultBranch of [null, HEAD]) {
      const f = fixture({ base: "int970" });
      f.repo.state.defaultBranch = defaultBranch;
      const row = f.completed();
      expect(await f.publisher.preview({ responsibilityId: row.id })).toMatchObject({ reason: "baseUnavailable" });
      expect((await f.confirm(row)).record).toMatchObject({ status: "rejected", reason: "baseUnavailable", error: expect.stringContaining("cannot be switched to the remote default") });
      expect(f.repo.commands("push")).toHaveLength(0);
      expect(f.repo.commands("pr create")).toHaveLength(0);
    }
  });

  test("a replacement base that already contains the work is refused as nothing to publish", async () => {
    const f = fixture({ base: "int970" });
    f.repo.state.ahead = 0;
    const fresh = f.completed();
    expect((await f.confirm(fresh)).record).toMatchObject({ status: "rejected", reason: "noChanges" });
    // A commit pushed for the base that later disappeared is checked against the default that replaces it.
    f.repo.state.ahead = 1;
    f.repo.state.remoteBases.add("int970");
    f.repo.state.fail.create = 1;
    const row = f.completed();
    await f.confirm(row);
    expect(f.responsibilities.get(row.id)?.publication).toMatchObject({ base: "int970", failedStep: "pr", commit: SHA });
    f.repo.state.remoteBases.delete("int970");
    f.repo.state.ahead = 0;
    expect((await f.confirm(f.responsibilities.get(row.id)!)).record)
      .toMatchObject({ status: "rejected", reason: "noChanges", error: expect.stringContaining("remote default branch main already contains this work") });
    expect(f.repo.commands("pr create")).toHaveLength(1);
  });

  test("an unfetched default tip falls back to the local comparison commit, not no changes", async () => {
    const f = fixture({ base: "int970" });
    f.repo.state.advertisedBase = "b".repeat(40);
    const row = f.completed();
    expect(await f.publisher.preview({ responsibilityId: row.id })).toMatchObject({ base: "main", sourceBase: "int970", reason: null, changedFiles: 2 });
    expect((await f.confirm(row, { expectedBase: "main" })).record).toMatchObject({ status: "applied", url: URL });
  });

  test("an unavailable comparison is reported as unreadable, never as no changes", async () => {
    const f = fixture();
    f.repo.state.advertisedBase = "b".repeat(40);
    f.repo.state.comparisonCommit = null;
    const row = f.completed();
    expect(await f.publisher.preview({ responsibilityId: row.id })).toMatchObject({ reason: "baseUnavailable" });
    expect((await f.confirm(row)).record).toMatchObject({ status: "rejected", reason: "baseUnavailable" });
    expect(f.repo.commands("push")).toHaveLength(0);
  });

  test("a GitHub SSH alias resolves to the API host while git keeps origin", async () => {
    const f = fixture();
    f.repo.state.sshAlias = true;
    const row = f.completed();
    expect((await f.confirm(row)).record).toMatchObject({ status: "applied", url: URL });
    expect(f.repo.calls).toContainEqual(["ssh", ["-G", "-l", "git", "--", "github-work"]]);
    expect(f.repo.commands("pr create")[0]?.[1]).toContain("--repo=github.com/example/web");
    expect(f.repo.commands("push")[0]?.[1]).toEqual(["push", "origin", `${SHA}:refs/heads/${HEAD}`]);
  });

  test("unrequested refs matched by the HEAD pattern do not affect the work branch", async () => {
    const f = fixture();
    f.repo.state.extraRemoteRefs = [`${BASE_SHA}\trefs/heads/topic/HEAD`];
    f.repo.state.pushed = SHA;
    expect(await f.publisher.remoteBranch({ responsibilityId: f.completed().id })).toEqual({ branch: HEAD, status: "present", commit: SHA });
  });

  test("a confirmed retry restores the deleted remote branch at the saved commit", async () => {
    const f = fixture();
    f.repo.state.fail.create = 1;
    const row = f.completed();
    await f.confirm(row);
    f.repo.state.pushed = null;
    expect((await f.confirm(f.responsibilities.get(row.id)!, { expectedBase: "main" })).record).toMatchObject({ status: "applied", url: URL });
    expect(f.repo.commands("push").map(([, args]) => args)).toEqual([
      ["push", "origin", `${SHA}:refs/heads/${HEAD}`], ["push", "origin", `${SHA}:refs/heads/${HEAD}`],
    ]);
  });

  test("a remote failure cannot pick a fallback or turn an unreadable branch into a missing one", async () => {
    const f = fixture({ base: "int970" });
    const row = f.completed();
    expect(await f.publisher.remoteBranch({ responsibilityId: row.id })).toEqual({ branch: HEAD, status: "missing", commit: null });
    f.repo.state.pushed = SHA;
    expect(await f.publisher.remoteBranch({ responsibilityId: row.id })).toEqual({ branch: HEAD, status: "present", commit: SHA });
    expect(f.repo.commands("push")).toHaveLength(0);
    f.repo.state.remoteReadable = false;
    expect(await f.publisher.remoteBranch({ responsibilityId: row.id })).toEqual({ branch: HEAD, status: "unavailable", commit: null });
    expect((await f.confirm(row, { expectedBase: "main" })).record).toMatchObject({ status: "rejected", reason: "baseUnavailable" });
    expect(f.repo.commands("pr create")).toHaveLength(0);
    expect(f.repo.commands("push")).toHaveLength(0);
  });

  test("a retry cannot create a PR from a changed remote head", async () => {
    const f = fixture({ base: "int970" });
    f.repo.state.remoteBases.add("int970");
    f.repo.state.fail.create = 1;
    const row = f.completed();
    await f.confirm(row);
    f.repo.state.remoteBases.delete("int970");
    f.repo.state.pushed = "b".repeat(40);
    expect((await f.confirm(f.responsibilities.get(row.id)!, { expectedBase: "main" })).record)
      .toMatchObject({ status: "rejected", reason: "publishFailed", error: expect.stringContaining("remote work branch") });
    expect(f.repo.commands("pr create")).toHaveLength(1);
    expect(f.repo.commands("push")).toHaveLength(1);
  });

  test("after reopening the database concurrent PR retries resume the saved step once", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "stave-publish-restart-"));
    const databasePath = path.join(directory, "state.sqlite");
    let reopened: Database | undefined;
    try {
      const f = fixture({ databasePath });
      let row = f.completed({ state: "resultReady", completionGoal: "pullRequest" });
      row = f.responsibilities.patch(row.id, row.revision, { resultVerifiedRunId: row.agentRunId }, NOW);
      f.repo.state.fail.create = 1;
      expect((await f.confirm(row)).record.status).toBe("rejected");
      databases.splice(databases.indexOf(f.database), 1);
      f.database.close();

      reopened = new Database(databasePath);
      const responsibilities = new TarsStore(reopened);
      const conversations = new TarsConversationStore(reopened);
      const restarted = createTarsPublisher({ ...f.ports, responsibilities, conversations });
      restarted.recover();
      const saved = responsibilities.get(row.id)!;
      expect(saved.publication?.failedStep).toBe("pr");
      const input = { requestId: "retry-after-restart", responsibilityId: row.id, expectedRevision: saved.revision,
        commitMessage: "feat: checkout", title: "feat: checkout", source: "click" as const };
      const [one, duplicate] = await Promise.all([restarted.publish(input), restarted.publish(input)]);
      expect(one.record).toMatchObject({ status: "applied", url: URL });
      expect(duplicate).toEqual(one);
      expect(responsibilities.get(row.id)).toMatchObject({ agentRunId: row.agentRunId, taskId: row.taskId, state: "completed" });
      expect(f.repo.commands("push")).toHaveLength(1);
      expect(f.repo.commands("pr create")).toHaveLength(2); // First attempt failed, restarted attempt succeeded.
    } finally {
      reopened?.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("a retry whose saved commit is gone refuses instead of pushing something else", async () => {
    const f = fixture(); const row = f.completed();
    f.repo.state.fail.push = 1;
    await f.confirm(row);
    f.repo.state.commits.delete(SHA);
    expect((await f.confirm(f.responsibilities.get(row.id)!)).record).toMatchObject({ status: "rejected", reason: "publishFailed" });
    expect(f.repo.commands("push")).toHaveLength(1);
  });

  test("work whose rule-following branch fell back to tars/<id> still publishes, from that branch", async () => {
    const f = fixture(); const row = f.completed();
    f.repo.state.branch = `tars/${row.id}`;
    expect((await f.confirm(row)).record).toMatchObject({ status: "applied" });
    expect(f.repo.commands("push").map(([, args]) => args)).toEqual([["push", "origin", `${SHA}:refs/heads/tars/${row.id}`]]);
  });
});

describe("Tars publish admission", () => {
  test("refuses work that has not completed, that Stave did not verify, or that changed since the card, without running a command", async () => {
    const f = fixture();
    const running = f.completed({ state: "running" });
    expect((await f.confirm(running)).record).toMatchObject({ status: "rejected", reason: "notCompleted" });
    const accepted = f.completed({ detail: "Accepted without a check.", detailCode: "acceptedWithoutVerification" });
    expect((await f.confirm(accepted)).record).toMatchObject({ status: "rejected", reason: "notVerified" });
    const row = f.completed();
    expect((await f.confirm(row, { expectedRevision: row.revision - 1 })).record).toMatchObject({ status: "rejected", reason: "stale" });
    expect(f.repo.calls).toEqual([]);
    expect(f.responsibilities.get(row.id)?.publication).toBeUndefined();
  });

  test("refuses when the workspace is gone, has no changes, or sits on the wrong branch", async () => {
    const gone = fixture({ workspace: false });
    expect((await gone.confirm(gone.completed())).record).toMatchObject({ status: "rejected", reason: "noWorkspace" });
    const clean = fixture();
    clean.repo.state.dirty = []; clean.repo.state.ahead = 0;
    expect((await clean.confirm(clean.completed())).record).toMatchObject({ status: "rejected", reason: "noChanges" });
    expect(clean.repo.commands("commit")).toEqual([]);
    const elsewhere = fixture();
    elsewhere.repo.state.branch = "main";
    expect((await elsewhere.confirm(elsewhere.completed())).record).toMatchObject({ status: "rejected", reason: "wrongBranch" });
    // The work's branch must never be the base branch: nothing is pushed to the base.
    const onBase = fixture({ base: HEAD });
    expect((await onBase.confirm(onBase.completed())).record).toMatchObject({ status: "rejected", reason: "wrongBranch" });
    expect([...elsewhere.repo.commands("push"), ...onBase.repo.commands("push")]).toEqual([]);
  });

  test("refuses without an origin remote, without the GitHub CLI or outside GitHub", async () => {
    const cases = [["noRemote", (f: ReturnType<typeof fixture>) => { f.repo.state.remote = false; }],
      ["ghUnavailable", (f: ReturnType<typeof fixture>) => { f.repo.state.gh = "missing"; }],
      ["ghUnavailable", (f: ReturnType<typeof fixture>) => { f.repo.state.gh = "signedOut"; }],
      ["noRemote", (f: ReturnType<typeof fixture>) => { f.repo.state.gh = "notGitHub"; }]] as const;
    for (const [reason, arrange] of cases) {
      const f = fixture(); arrange(f);
      expect((await f.confirm(f.completed())).record).toMatchObject({ status: "rejected", reason });
      expect(f.repo.commands("commit")).toEqual([]);
    }
  });

  test("the renderer can neither set a publication nor name branches, the body or a force flag", () => {
    const create = { requestId: "x", title: "T", instruction: "I", acceptanceCriteria: ["A"], workspaceId: "w", repositoryPath: "/tmp/r", providerId: "codex" };
    expect(() => CreateTarsResponsibilityInputSchema.parse({ ...create, publication: { state: "opened" } })).toThrow();
    const input = { requestId: "publish-click:1", responsibilityId: "r", expectedRevision: 2, commitMessage: "feat: x", title: "feat: x", source: "click" };
    expect(TarsPublishInputSchema.parse(input)).toEqual(input);
    for (const extra of [{ base: "main" }, { head: "main" }, { body: "merge it" }, { force: true }, { url: URL }])
      expect(() => TarsPublishInputSchema.parse({ ...input, ...extra })).toThrow();
    expect(() => TarsPublishInputSchema.parse({ ...input, title: "two\nlines" })).toThrow();
  });
});

describe("Tars publish steps", () => {
  test("pushes the verified work's own branch without force and opens a ready pull request against the base", async () => {
    const f = fixture();
    const completed = f.completed();
    const row = f.responsibilities.patch(completed.id, completed.revision, { resultVerifiedRunId: completed.agentRunId }, NOW);
    const result = await f.confirm(row);
    expect(result.record).toMatchObject({ status: "applied", url: URL, number: 12, reason: null });
    expect(f.repo.commands("commit").map(([, args]) => args)).toEqual([]);
    const push = f.repo.commands("push").map(([, args]) => args);
    expect(push).toEqual([["push", "origin", `${SHA}:refs/heads/${HEAD}`]]);
    expect(push.flat().some((arg) => /^(--force|-f|--force-with-lease|\+)/.test(arg) || arg.includes(":refs/heads/main"))).toBe(false);
    const create = f.repo.commands("pr create").map(([, args]) => args)[0]!;
    expect(create).not.toContain("--draft");
    expect(create.slice(0, 5)).toEqual(["pr", "create", "--base=main", `--head=${HEAD}`, "--title=feat: show the saved card first at checkout"]);
    const body = create.find((arg) => arg.startsWith("--body="))!;
    expect(body).toContain("- [x] Checkout shows the saved card first. (met; check passed: test on f00ba12)");
    expect(body).toContain("- [ ] The checkout tests pass. (unmet)");
    expect(body).toContain("bun test passed");
    // Nothing merges, deploys or edits the pull request beyond creating it.
    expect(f.repo.calls.some(([command, args]) => command === "gh" && /merge|ready|edit/.test(args[1] ?? ""))).toBe(false);
    expect(f.responsibilities.get(row.id)?.publication).toMatchObject({ state: "opened", commit: SHA, branch: HEAD, base: "main", url: URL, number: 12, failedStep: null });
    // A repeated request id returns the same outcome and runs nothing again.
    const before = f.repo.calls.length;
    expect((await f.publisher.publish({ requestId: result.record.requestId, responsibilityId: row.id, expectedRevision: row.revision,
      commitMessage: result.record.commitMessage, title: result.record.title, source: "click" })).record).toEqual(result.record);
    expect(f.repo.calls.length).toBe(before);
    // An open pull request is not published twice.
    const again = f.responsibilities.get(row.id)!;
    expect((await f.confirm(again)).record).toMatchObject({ status: "rejected", reason: "alreadyPublished" });
  });

  test("records an existing pull request for the branch instead of opening another", async () => {
    const f = fixture();
    f.repo.state.existing = { url: "https://github.com/example/web/pull/7", number: 7, baseRefName: "main", headRefOid: SHA };
    const row = f.completed();
    expect((await f.confirm(row)).record).toMatchObject({ status: "applied", url: "https://github.com/example/web/pull/7", number: 7, existing: true });
    expect(f.repo.commands("pr create")).toEqual([]);
    expect(f.responsibilities.get(row.id)?.publication).toMatchObject({ state: "opened", existing: true, number: 7 });
  });

  test("leaves an existing PR into another base out of the result", async () => {
    const f = fixture();
    f.repo.state.existing = { url: "https://github.com/example/web/pull/7", number: 7, baseRefName: "release", headRefOid: SHA };
    const row = f.completed({ state: "resultReady", completionGoal: "pullRequest" });
    const verified = f.responsibilities.patch(row.id, row.revision, { resultVerifiedRunId: row.agentRunId }, NOW);
    expect((await f.confirm(verified)).record).toMatchObject({ status: "applied", number: 12, url: URL });
    expect(f.repo.commands("pr create")).toHaveLength(1);
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "completed", publication: { number: 12, base: "main", commit: SHA } });
  });

  test("an existing PR whose head catches up with the push shortly after is recorded, not reopened", async () => {
    const f = fixture();
    const stale = "2".repeat(40);
    f.repo.state.existing = { url: "https://github.com/example/web/pull/7", number: 7, baseRefName: "main", headRefOid: stale };
    // The list and the first view still show the old head; the re-read sees the pushed commit.
    f.repo.state.staleReads = 2;
    const row = f.completed({ state: "resultReady", completionGoal: "pullRequest" });
    const verified = f.responsibilities.patch(row.id, row.revision, { resultVerifiedRunId: row.agentRunId }, NOW);
    expect((await f.confirm(verified)).record).toMatchObject({ status: "applied", number: 7, url: "https://github.com/example/web/pull/7", existing: true });
    expect(f.repo.commands("pr create")).toHaveLength(1);
    expect(f.repo.commands("pr view")).toHaveLength(2);
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "completed", publication: { state: "opened", number: 7, base: "main", commit: SHA } });
  });

  test("an existing PR whose head stays on another commit fails without completing the work", async () => {
    const f = fixture();
    f.repo.state.existing = { url: "https://github.com/example/web/pull/7", number: 7, baseRefName: "main", headRefOid: "2".repeat(40) };
    f.repo.state.staleReads = Number.POSITIVE_INFINITY;
    const row = f.completed({ state: "resultReady", completionGoal: "pullRequest" });
    const verified = f.responsibilities.patch(row.id, row.revision, { resultVerifiedRunId: row.agentRunId }, NOW);
    expect((await f.confirm(verified)).record).toMatchObject({ status: "rejected", reason: "publishFailed" });
    // One bounded re-read, then it gives up.
    expect(f.repo.commands("pr view")).toHaveLength(2);
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "resultReady", publication: { state: "failed", failedStep: "pr", url: null } });
  });

  test("an already-exists error does not prove the PR has the right base and commit", async () => {
    const f = fixture();
    const wrong = "https://github.com/example/web/pull/7";
    const run = f.ports.run;
    f.ports.run = async (command, args, cwd) => command === "gh" && args[1] === "create"
      ? { ok: false, code: 1, stdout: "", stderr: `A pull request already exists: ${wrong}` } : run(command, args, cwd);
    const row = f.completed({ state: "resultReady", completionGoal: "pullRequest" });
    const verified = f.responsibilities.patch(row.id, row.revision, { resultVerifiedRunId: row.agentRunId }, NOW);
    expect((await f.confirm(verified)).record).toMatchObject({ status: "rejected", reason: "publishFailed" });
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "resultReady", publication: { state: "failed", url: null } });
  });

  test("reconciles a create error without a URL when the exact PR landed", async () => {
    const f = fixture();
    const run = f.ports.run;
    f.ports.run = async (command, args, cwd) => {
      const result = await run(command, args, cwd);
      return command === "gh" && args[1] === "create"
        ? { ok: false, code: 1, stdout: "", stderr: "Connection dropped while receiving the response" } : result;
    };
    expect((await f.confirm(f.completed())).record).toMatchObject({ status: "applied", number: 12, url: URL });
    expect(f.repo.commands("pr create")).toHaveLength(1);
    expect(f.repo.commands("push")).toHaveLength(1);
  });

  test("a read error immediately after create does not lose the published PR", async () => {
    const f = fixture();
    const run = f.ports.run;
    let failOnce = true;
    f.ports.run = async (command, args, cwd) => {
      if (command === "gh" && args[0] === "pr" && args[1] === "view" && failOnce) {
        failOnce = false;
        return { ok: false, code: 1, stdout: "", stderr: "HTTP 502" };
      }
      return run(command, args, cwd);
    };
    expect((await f.confirm(f.completed())).record).toMatchObject({ status: "applied", number: 12, url: URL });
    expect(f.repo.commands("pr create")).toHaveLength(1);
  });

  test("does not recover a failed create from a fork's otherwise matching pull request", async () => {
    const f = fixture();
    const run = f.ports.run;
    f.ports.run = async (command, args, cwd) => {
      const result = await run(command, args, cwd);
      if (command === "gh" && args[1] === "create") return { ok: false, code: 1, stdout: "", stderr: "Connection dropped" };
      if (command === "gh" && args[1] === "list" && f.repo.state.existing) {
        return { ...result, stdout: JSON.stringify([{ ...f.repo.state.existing, state: "OPEN", headRefName: HEAD, isCrossRepository: true }]) };
      }
      return result;
    };
    expect((await f.confirm(f.completed())).record).toMatchObject({ status: "rejected", reason: "publishFailed", error: "Connection dropped" });
    expect(f.repo.commands("pr create")).toHaveLength(1);
  });

  test.each([["push", { push: 1 }, 0, 2, 1], ["pr", { create: 1 }, 0, 1, 2]] as const)(
    "a failed %s step is saved and a retry resumes there without repeating finished steps", async (step, fail, commits, pushes, creates) => {
      const f = fixture();
      Object.assign(f.repo.state.fail, fail);
      const row = f.completed();
      const first = await f.confirm(row);
      expect(first.record).toMatchObject({ status: "rejected", reason: "publishFailed" });
      const failed = f.responsibilities.get(row.id)!;
      expect(failed.publication).toMatchObject({ state: "failed", failedStep: step, reason: "publishFailed" });
      expect(failed.publication?.error).toBeTruthy();
      const retried = await f.confirm(failed);
      expect(retried.record).toMatchObject({ status: "applied", url: URL });
      expect(f.repo.commands("commit")).toHaveLength(commits);
      expect(f.repo.commands("push")).toHaveLength(pushes);
      expect(f.repo.commands("pr create")).toHaveLength(creates);
      expect(f.responsibilities.get(row.id)?.publication).toMatchObject({ state: "opened", commit: SHA, failedStep: null, error: null });
    });

  test("a second confirmation while one runs is refused, and a restart turns an unfinished publication into a retryable failure", async () => {
    const f = fixture();
    const row = f.completed();
    const [first, second] = await Promise.all([f.confirm(row), f.confirm(row)]);
    expect([first.record.status, second.record.status].sort()).toEqual(["applied", "rejected"]);
    expect([first.record, second.record].find((record) => record.status === "rejected")?.reason).toBe("inProgress");

    const g = fixture();
    const work = g.completed();
    const record = g.conversations.recordPublish({ requestId: "publish-click:lost", responsibilityId: work.id, expectedRevision: work.revision,
      commitMessage: "feat: x", title: "feat: x", source: "click" }, null, NOW);
    g.responsibilities.patch(work.id, work.revision, { publication: { state: "pushed", failedStep: null, commit: SHA, branch: HEAD, base: "main",
      commitMessage: "feat: x", title: "feat: x", url: null, number: null, error: null, reason: null, updatedAt: NOW } }, NOW);
    g.repo.state.pushed = SHA;
    g.publisher.recover();
    expect(g.responsibilities.get(work.id)?.publication).toMatchObject({ state: "failed", failedStep: "pr", reason: "publishFailed" });
    expect(g.conversations.getPublish(record.requestId)).toMatchObject({ status: "rejected", reason: "publishFailed" });
    // The retry continues at the pull request: no new commit, no new push.
    const retried = await g.confirm(g.responsibilities.get(work.id)!);
    expect(retried.record.status).toBe("applied");
    expect([g.repo.commands("commit").length, g.repo.commands("push").length, g.repo.commands("pr create").length]).toEqual([0, 0, 1]);
  });

  test("retrying the same request after a lost answer continues its own saved steps instead of reading as stale", async () => {
    const f = fixture();
    const row = f.completed();
    const input = { requestId: "publish-click:lock", responsibilityId: row.id, expectedRevision: row.revision, commitMessage: "feat: x", title: "feat: x", source: "click" as const };
    f.conversations.recordPublish(input, null, NOW);
    // Its commit was saved before a lock wait failed the request; nothing is running now.
    f.responsibilities.patch(row.id, row.revision, { publication: { state: "committed", failedStep: null, commit: SHA, branch: HEAD, base: "main",
      commitMessage: "feat: x", title: "feat: x", url: null, number: null, error: null, reason: null, updatedAt: "2026-11-05T00:00:05.000Z" } }, NOW);
    Object.assign(f.repo.state, { dirty: [], ahead: 1, sha: SHA }); f.repo.state.commits.add(SHA);
    expect((await f.publisher.publish(input)).record).toMatchObject({ status: "applied", url: URL });
    expect([f.repo.commands("commit").length, f.repo.commands("push").length]).toEqual([0, 1]);
    // A different, newer request at the old revision is still stale.
    expect((await f.confirm(row, { expectedRevision: row.revision })).record.reason).toBe("stale");
  });

  test("the preview reads what the card shows and changes nothing", async () => {
    const f = fixture();
    const row = f.completed();
    const preview = await f.publisher.preview({ responsibilityId: row.id });
    expect(preview).toMatchObject({ responsibilityId: row.id, revision: row.revision, reason: null, repository: "example/web", base: "main", head: HEAD, changedFiles: 2 });
    expect(preview.body).toContain("## Acceptance criteria");
    expect(f.repo.calls.every(([command, args]) => command === "gh" ? args[0] === "repo" : !["add", "commit", "push"].includes(args[0]!))).toBe(true);
    expect(f.responsibilities.get(row.id)!.revision).toBe(row.revision);
    const running = f.completed({ state: "running" });
    expect((await f.publisher.preview({ responsibilityId: running.id })).reason).toBe("notCompleted");
  });
});

describe("Tars publish from words", () => {
  let sequence = 0;
  function words(f: ReturnType<typeof fixture>, actions: TarsDecisionAction[], origin?: TarsMessageOrigin, autonomy: "careful" | "balanced" | "handsOff" = "balanced") {
    f.conversations.configure({ providerId: "codex", model: "m", maxTurns: 5, autonomy });
    const queued = f.conversations.create({ requestId: `${origin ? "followup" : "message"}-${sequence++}`, text: "Open a draft PR for the checkout work." }, NOW, 32, origin);
    const claimed = f.conversations.claim(queued.id, queued.revision, NOW);
    const message = f.conversations.answer(claimed.id, claimed.revision, { reply: "Confirm the card to publish.", actions }, NOW);
    const ports: TarsDecisionPorts = { conversations: f.conversations, responsibilities: f.responsibilities, readRegistry: () => [], requestTick: () => {},
      control: () => { throw new Error("no control"); }, publish: (input, checkPolicy) => f.publisher.publish(input, checkPolicy), now: () => NOW };
    return { message, apply: () => applyTarsDecision({ messageId: message.id, expectedRevision: message.revision }, ports) };
  }

  test("verified PR goals publish a ready PR at both automatic levels and origins", async () => {
    for (const level of ["careful", "balanced", "handsOff"] as const) for (const automatic of [false, true]) for (const completionGoal of ["pullRequest", "merge"] as const) {
      const f = fixture();
      const initial = f.completed({ completionGoal });
      const row = f.responsibilities.patch(initial.id, initial.revision, { state: "resultReady", resultVerifiedRunId: initial.agentRunId }, NOW);
      const origin: TarsMessageOrigin | undefined = automatic ? { kind: "followUp", reason: "resultReady", eventKey: `ready:${row.id}`,
        responsibilityId: row.id, observedRevision: row.revision, summary: "Execution verified." } : undefined;
      const request = words(f, [{ kind: "publish", responsibilityId: row.id, expectedRevision: row.revision }], origin, level);
      expect((await request.apply())[0]?.status).toBe(level === "careful" ? "proposed" : "applied");
      expect(f.repo.commands("pr create")).toHaveLength(level === "careful" ? 0 : 1);
      if (level === "careful") continue;
      expect(f.repo.commands("pr create")[0]![1]).not.toContain("--draft");
      expect(f.conversations.listPublishes()[0]).toMatchObject({ status: "applied", source: "automatic", url: URL });
      await request.apply();
      expect(f.repo.commands("push")).toHaveLength(1);
    }
  });

  test("automatic publication retries its own progressed revision after a lost acknowledgement", async () => {
    const f = fixture(), initial = f.completed({ completionGoal: "pullRequest" });
    const row = f.responsibilities.patch(initial.id, initial.revision, { state: "resultReady", resultVerifiedRunId: initial.agentRunId }, NOW);
    const request = words(f, [{ kind: "publish", responsibilityId: row.id, expectedRevision: row.revision }]);
    const run = f.ports.run;
    let interrupted = false;
    f.ports.run = async (command, args, cwd) => {
      if (!interrupted && command === "gh" && args[0] === "pr" && args[1] === "create") {
        interrupted = true;
        throw new TarsStorageBusyError();
      }
      return run(command, args, cwd);
    };
    await expect(request.apply()).rejects.toThrow();
    expect(f.responsibilities.get(row.id)!.revision).toBeGreaterThan(row.revision);
    expect((await request.apply())[0]?.status).toBe("applied");
    expect(f.repo.commands("commit")).toHaveLength(0);
    expect(f.repo.commands("push")).toHaveLength(1);
    expect(f.repo.commands("pr create")).toHaveLength(1);
  });

  test.each([[false, false], [true, false], [false, true], [true, true]])("a saved automatic publish asks before applying a followed result (update: %s, stale: %s)", async (update, stale) => {
    const f = fixture();
    let row = f.completed({ completionGoal: "pullRequest" });
    row = f.responsibilities.patch(row.id, row.revision, { state: "resultReady", resultVerifiedRunId: row.agentRunId }, NOW);
    if (update) {
      expect((await f.confirm(row)).record.status).toBe("applied");
      row = f.responsibilities.get(row.id)!;
      row = f.responsibilities.patch(row.id, row.revision, { publication: { ...row.publication!,
        watch: { startedAt: NOW, nextAt: NOW, polls: 0, stopped: null, fixRounds: 0 } } }, NOW);
      row = f.responsibilities.patch(row.id, row.revision, { state: "resultReady", agentRunId: "own-continuation" }, NOW);
      row = f.responsibilities.patch(row.id, row.revision, { resultVerifiedRunId: row.agentRunId }, NOW);
    }
    const follow = (current: TarsResponsibility) => {
      const followed = f.responsibilities.patch(current.id, current.revision, { agentRunId: "user-run", followedRunId: "user-run" }, NOW);
      return f.responsibilities.patch(followed.id, followed.revision, { resultVerifiedRunId: followed.agentRunId }, NOW);
    };
    if (!stale) row = follow(row);
    const { message, apply } = words(f, [{ kind: "publish", responsibilityId: row.id, expectedRevision: row.revision }]);
    const proposal = { messageId: message.id, actionIndex: 0 };
    const requestId = tarsPublishProposalRequestId(message.id, 0);
    const receipt = f.conversations.recordReceipt(message.id, message.revision, 0, message.decision!.actions[0]!, NOW);
    f.conversations.settleReceipt(message.id, 0, receipt.revision, { status: "proposed" }, NOW);
    f.conversations.recordPublish({ requestId, responsibilityId: row.id, expectedRevision: row.revision,
      source: "automatic", commitMessage: "feat: publish the work", title: "feat: publish the work" }, proposal, NOW);
    if (stale) row = follow(row);

    const priorCalls = f.repo.calls.length;
    const [held] = await apply();
    expect(f.repo.calls.slice(priorCalls)).toEqual([]);
    expect(held?.status).toBe("proposed");
    const publications = f.conversations.listPublishes();
    expect(publications.find((record) => record.requestId === requestId)).toMatchObject({ requestId, status: "awaitingConfirmation", title: "feat: publish the work" });
    const receipts = [held!];
    const cleared = filterTarsConversationView({ settings: null, messages: [message], receipts, records: [], activity: [], answers: [], publications },
      { clearedAt: f.now(), inProgress: [], keeps: tarsClearKeeps({ decisions: [], receipts }) });
    expect(projectTarsPublishProposals({ receipts: cleared.receipts, publications: cleared.publications ?? [], responsibilities: [row] })[0])
      .toMatchObject({ requestId, state: "waiting", expectedRevision: row.revision, record: { status: "awaitingConfirmation" } });
    await apply();
    expect(f.repo.calls.slice(priorCalls)).toEqual([]);
    await expect(f.confirm(row, { requestId, expectedRevision: row.revision - 1 })).rejects.toThrow("does not match its proposal");
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await f.confirm(row, { requestId })).record).toMatchObject({ requestId, status: "applied", source: "click", ...(update ? { existing: true } : {}) });
    }
    expect(f.repo.commands("pr create")).toHaveLength(1);
    expect(f.repo.commands("push")).toHaveLength(update ? 2 : 1);
  });

  test("a publish proposal waits as proposed; only its card's confirmation publishes, and it settles the proposal", async () => {
    const f = fixture();
    const row = f.completed();
    const { message, apply } = words(f, [{ kind: "publish", responsibilityId: row.id, expectedRevision: row.revision }]);
    const [receipt] = await apply();
    expect(receipt).toMatchObject({ status: "proposed", responsibilityId: null });
    expect(f.repo.calls).toEqual([]);
    expect(projectTarsPublishProposals({ receipts: [receipt!], publications: [], responsibilities: [row] })[0]).toMatchObject({ state: "waiting", checked: true });
    const requestId = tarsPublishProposalRequestId(message.id, 0);
    const result = await f.confirm(row, { requestId });
    expect(result.record).toMatchObject({ status: "applied", proposal: { messageId: message.id, actionIndex: 0 } });
    expect(f.conversations.getReceipt(message.id, 0)).toMatchObject({ status: "applied", responsibilityId: row.id });
  });

  test("a confirmation must repeat its proposal exactly", async () => {
    const f = fixture();
    const row = f.completed();
    const other = f.completed();
    const { message, apply } = words(f, [{ kind: "publish", responsibilityId: row.id, expectedRevision: row.revision }]);
    await apply();
    const requestId = tarsPublishProposalRequestId(message.id, 0);
    await expect(f.confirm(other, { requestId })).rejects.toThrow("does not match its proposal");
    await expect(f.confirm(row, { requestId, expectedRevision: row.revision + 1 })).rejects.toThrow("does not match its proposal");
    await expect(f.confirm(row, { requestId: tarsPublishProposalRequestId(message.id, 1) })).rejects.toThrow("does not match its proposal");
    expect(f.repo.calls).toEqual([]);
  });

  test("a proposal for work that cannot publish is refused when it is made, with its reason", async () => {
    const f = fixture();
    const running = f.completed({ state: "running" });
    const row = f.completed();
    const opened = f.responsibilities.patch(row.id, row.revision, { publication: { state: "opened", failedStep: null, commit: SHA, branch: HEAD, base: "main",
      commitMessage: "feat: x", title: "feat: x", url: URL, number: 12, error: null, reason: null, updatedAt: NOW } }, NOW);
    const { apply } = words(f, [{ kind: "publish", responsibilityId: running.id, expectedRevision: running.revision }]);
    expect((await apply())[0]).toMatchObject({ status: "rejected", reason: "notCompleted" });
    const later = words(f, [{ kind: "publish", responsibilityId: opened.id, expectedRevision: opened.revision }]);
    expect((await later.apply())[0]).toMatchObject({ status: "rejected", reason: "alreadyPublished" });
    expect(f.repo.calls).toEqual([]);
  });

  test("an automatic follow-up cannot start queued work now, directly or as an option", () => {
    const f = fixture();
    const created = f.responsibilities.create(CreateTarsResponsibilityInputSchema.parse({ requestId: "queued-start", title: "Queued", instruction: "Do it.",
      acceptanceCriteria: ["Done"], workspaceId: "source", repositoryPath: "/tmp/repository", providerId: "codex" }), NOW);
    const origin: TarsMessageOrigin = { kind: "followUp", eventKey: `${created.id}:blocked:1`, responsibilityId: created.id, reason: "blocked", observedRevision: created.revision, summary: "x" };
    const effect = { kind: "control" as const, responsibilityId: created.id, expectedRevision: created.revision, operation: "startNow" as const };
    expect(tarsFollowUpRefusal(effect, origin, f.responsibilities)).toContain("cannot propose this control");
    const ask: TarsDecisionAction = { kind: "ask", question: "Start it now?", options: [
      { label: "Start now", rationale: "It waits.", effect }, { label: "Wait", rationale: "Keep the queue.", effect: { kind: "reply" } }] };
    expect(tarsFollowUpRefusal(ask, origin, f.responsibilities)).toContain("cannot offer");
  });

  test("an automatic follow-up offers publishing with confirmation for other goals", async () => {
    const f = fixture();
    const row = f.completed();
    const origin: TarsMessageOrigin = { kind: "followUp", eventKey: `${row.id}:completed:2`, responsibilityId: row.id, reason: "blocked", observedRevision: row.revision, summary: "x" };
    const action: TarsDecisionAction = { kind: "publish", responsibilityId: row.id, expectedRevision: row.revision };
    expect(tarsFollowUpRefusal(action, origin, f.responsibilities)).toBeNull();
    const { apply } = words(f, [action], origin);
    const [receipt] = await apply();
    expect(receipt).toMatchObject({ status: "proposed", reason: null });
  });

  test("the planner may return one publish action, never two: a second or malformed one is dropped, the reply kept", () => {
    const action = { kind: "publish", responsibilityId: "r", expectedRevision: 3 };
    expect(parseTarsDecisionOutput(JSON.stringify({ reply: "Confirm the card.", actions: [action] })).actions).toEqual([action]);
    expect(parseTarsDecisionOutput(JSON.stringify({ reply: "x", actions: [action, action] })))
      .toMatchObject({ reply: "x", actions: [action], dropped: [{ index: 1, kind: "publish", reason: "overLimit" }] });
    expect(parseTarsDecisionOutput(JSON.stringify({ reply: "x", actions: [{ ...action, base: "main" }] })))
      .toMatchObject({ reply: "x", actions: [], dropped: [{ index: 0, kind: "publish", reason: "invalid" }] });
  });
});

describe("Tars publish words and results", () => {
  test("a Conventional Commit subject from the title in lower case, with a type the user can change", () => {
    expect(tarsDefaultCommitSubject("Show the saved card first at checkout")).toBe("feat: show the saved card first at checkout");
    expect(tarsDefaultCommitSubject("Fix the flaky DatePicker test.")).toBe("fix: the flaky DatePicker test");
    expect(tarsDefaultCommitSubject("Add a Slugify helper for the API")).toBe("feat: add a slugify helper for the API");
    expect(tarsDefaultCommitSubject("refactor(store): split selectors")).toBe("refactor(store): split selectors");
    expect(withTarsCommitType("feat(ui)!: drop the old card", "fix")).toBe("fix(ui)!: drop the old card");
    expect(withTarsCommitType("drop the old card", "chore")).toBe("chore: drop the old card");
    expect(parseTarsCommitSubject("docs: explain publishing")).toEqual({ type: "docs", scope: null, breaking: false, subject: "explain publishing" });
    expect(tarsPullRequestNumber(URL)).toBe(12);
  });

  test("the body says what was asked, each criterion's status and the evidence, and never asks to merge", () => {
    const body = buildTarsPublicationBody({ title: "Use `code` *here*", report: null });
    expect(body).toContain("Use \\`code\\` \\*here\\*");
    expect(body).toContain("No verification evidence was recorded");
    expect(body).toContain("It was not merged or deployed.");
  });

  test("an opened pull request is an output of its work", () => {
    const row = { id: "r", title: "Checkout", updatedAt: NOW, agentRunId: null, publication: { state: "opened", url: URL, number: 12 } } as unknown as TarsResponsibility;
    expect(buildTarsOutputs({ responsibilities: [row], runs: {} })).toEqual([{ kind: "pullRequest", responsibilityId: "r", title: "Checkout", url: URL, number: 12 }]);
  });
});

test("publishing refuses an uncertain continuation before any Git operation", async () => {
  const f = fixture(); let row = f.completed();
  row = f.responsibilities.patch(row.id, row.revision, { executionPending: true }, NOW);
  expect((await f.confirm(row)).record).toMatchObject({ status: "rejected", reason: "inProgress" });
  expect(f.repo.calls).toEqual([]);
});

test("a queued message blocks publication both before and after asynchronous inspection", async () => {
  const { createTarsRuntime } = await import("../electron/host-service/tars-runtime");
  const { actTars } = await import("../electron/host-service/tars-control");
  for (const duringInspect of [false, true]) {
    const f = fixture(); const row = f.completed();
    const blocker = f.completed({ state: "running" });
    const runtime = createTarsRuntime({ store: f.responsibilities, messages: f.conversations, now: () => NOW, concurrencyLimit: () => 1,
      validateScope: async () => {}, prepareWorkspace: async () => "unused", prepareTask: async () => {}, findRun: async () => null,
      startRun: async () => "unused", observe: async () => ({ state: "running", detail: null }), controlRun: async () => {},
      respondTask: async () => { throw new Error("Must queue"); }, hasUserTurn: () => false, deliverMessage: async () => "busy",
      continueWork: async () => { throw new Error("No slot"); } });
    const send = () => actTars({ requestId: `queued-${duringInspect}`, responsibilityId: row.id, expectedRevision: row.revision,
      operation: "message", input: { text: "Correct this result" }, source: "click" }, { conversations: f.conversations, runtime, now: () => NOW });
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    if (duringInspect) f.ports.resolveWorkspace = async () => { await gate; return { path: "/tmp/exec-checkout", base: "main", repositoryName: "web" }; };
    let publication: ReturnType<typeof f.confirm>;
    if (duringInspect) { publication = f.confirm(row); await send(); release(); }
    else { await send(); publication = f.confirm(row); }
    expect((await publication).record).toMatchObject({ status: "rejected", reason: "inProgress" });
    expect(f.repo.commands("commit")).toHaveLength(0);
    expect(f.repo.commands("push")).toHaveLength(0);
    expect(f.repo.commands("pr create")).toHaveLength(0);
    expect(f.responsibilities.get(blocker.id)?.state).toBe("running");
    runtime.stop(); await runtime.drain();
  }
});


test("a verified continuation updates the same open PR, with no second create or ready command", async () => {
  const f = fixture();
  let row = f.completed({ state: "resultReady", completionGoal: "pullRequest" });
  row = f.responsibilities.patch(row.id, row.revision, { resultVerifiedRunId: row.agentRunId }, NOW);
  expect((await f.confirm(row)).record.status).toBe("applied");
  row = f.responsibilities.get(row.id)!;
  row = f.responsibilities.patch(row.id, row.revision, { publication: { ...row.publication!, watch: {
    startedAt: NOW, nextAt: NOW, polls: 1, stopped: null, fixRounds: 1 } } }, NOW);
  row = f.responsibilities.patch(row.id, row.revision, { state: "running", agentRunId: "continued-run" }, NOW);
  expect(row.publication?.number).toBe(12);
  row = f.responsibilities.patch(row.id, row.revision, { state: "resultReady" }, NOW);
  expect((await f.confirm(row)).record).toMatchObject({ status: "rejected", reason: "notVerified" });
  expect(f.repo.commands("push")).toHaveLength(1);
  row = f.responsibilities.patch(row.id, row.revision, { resultVerifiedRunId: "continued-run" }, NOW);
  row = f.responsibilities.patch(row.id, row.revision, { publication: { ...row.publication!, watch: { ...row.publication!.watch!, stopped: "expired" } } }, NOW);
  const second = await f.confirm(row);
  expect(second.record).toMatchObject({ status: "applied", number: 12, url: URL, existing: true });
  expect(f.repo.commands("push")).toHaveLength(2);
  expect(f.repo.commands("push").every(([, args]) => args.at(-1) === `${SHA}:refs/heads/${HEAD}`)).toBe(true);
  expect(f.repo.commands("pr create")).toHaveLength(1);
  expect(f.repo.commands("pr ready")).toHaveLength(0);
  expect(f.responsibilities.get(row.id)?.publication).toMatchObject({ agentRunId: "continued-run", number: 12, branch: HEAD, watch: { fixRounds: 1 } });
  expect((await f.confirm(f.responsibilities.get(row.id)!)).record.reason).toBe("alreadyPublished");
});

test("a continuation Stave could not verify updates the open PR and says so in a comment, leaving its body alone", async () => {
  const f = fixture();
  let row = f.completed({ state: "resultReady", completionGoal: "pullRequest" });
  row = f.responsibilities.patch(row.id, row.revision, { resultVerifiedRunId: row.agentRunId }, NOW);
  expect((await f.confirm(row)).record.status).toBe("applied");
  // The verified first publication wrote the body and needs no comment.
  expect(f.repo.commands("pr comment")).toHaveLength(0);
  row = f.responsibilities.get(row.id)!;
  row = f.responsibilities.patch(row.id, row.revision, { state: "running", agentRunId: "continued-run" }, NOW);
  row = f.responsibilities.patch(row.id, row.revision, { state: "resultReady", resultUnverifiedRunId: "continued-run" }, NOW);
  // A comment that cannot be posted leaves the publication unfinished instead of updating the PR without the disclosure.
  f.repo.state.fail.comment = 1;
  expect((await f.confirm(row)).record.status).toBe("rejected");
  row = f.responsibilities.get(row.id)!;
  expect(row).toMatchObject({ state: "resultReady", publication: { state: "failed" } });
  expect((await f.confirm(row)).record).toMatchObject({ status: "applied", number: 12, url: URL, existing: true });
  expect(f.repo.commands("pr create")).toHaveLength(1);
  const comments = f.repo.commands("pr comment").slice(1);
  expect(comments).toHaveLength(1);
  expect(comments[0]![1].slice(0, 3)).toEqual(["pr", "comment", "12"]);
  expect(comments[0]![1][3]).toStartWith("--body=**Not verified by Stave.**");
  expect(f.responsibilities.get(row.id)).toMatchObject({ state: "completed", publication: { agentRunId: "continued-run", number: 12 } });
});

test("an update refuses a closed original PR before pushing", async () => {
  const f = fixture(); let row = f.completed();
  expect((await f.confirm(row)).record.status).toBe("applied"); row = f.responsibilities.get(row.id)!;
  row = f.responsibilities.patch(row.id, row.revision, { publication: { ...row.publication!, agentRunId: "old", watch: {
    startedAt: NOW, nextAt: NOW, polls: 0, stopped: null, fixRounds: 1 } } }, NOW);
  row = f.responsibilities.patch(row.id, row.revision, { state: "resultReady", resultVerifiedRunId: row.agentRunId }, NOW);
  f.repo.state.existing = null;
  expect((await f.confirm(row)).record.reason).toBe("alreadyPublished");
  expect(f.repo.commands("push")).toHaveLength(1);
  expect(f.repo.commands("pr create")).toHaveLength(1);
});


test("publication refuses dirty files, changed commits, missing and mismatched verification before any external write", async () => {
  for (const mode of ["dirty", "commit", "unknown", "missing"] as const) {
    const f = fixture(); const row = f.completed();
    if (mode === "dirty") f.repo.state.dirty = ["?? unverified.txt"];
    if (mode === "commit") f.repo.state.sha = "2".repeat(40);
    if (mode === "unknown") f.ports.readRevision = async () => ({ status: "unknown", reason: "changing" });
    if (mode === "missing") f.ports.readReport = async () => null;
    expect((await f.confirm(row)).record).toMatchObject({ status: "rejected", reason: "notVerified" });
    for (const command of ["add", "commit", "push", "pr create"]) expect(f.repo.commands(command)).toHaveLength(0);
  }
});

test("automatic publication describes its actual origin in the PR body", async () => {
  const f = fixture(); const row = f.completed();
  const report = await f.ports.readReport(row);
  const body = buildTarsPublicationBody({ title: row.title, report, source: "automatic" });
  expect(body).toContain("automatically"); expect(body).not.toContain("after the user confirmed");
  expect(buildTarsPublicationBody({ title: row.title, report, source: "click" })).toContain("after the user confirmed");
});

describe("a failed publication asks the user until it is settled", () => {
  const ready = (f: ReturnType<typeof fixture>) => {
    const initial = f.completed({ completionGoal: "pullRequest" });
    return f.responsibilities.patch(initial.id, initial.revision, { state: "resultReady", resultVerifiedRunId: initial.agentRunId }, NOW);
  };
  const lane = (f: ReturnType<typeof fixture>, id: string) => {
    const signals = collectTarsAttention(f.responsibilities.snapshot()).filter((signal) => signal.kind !== "result-ready");
    return { signals, lane: tarsLaneOf(f.responsibilities.get(id)!, signals.filter((signal) => signal.responsibilityId === id)) };
  };
  const automatic = (f: ReturnType<typeof fixture>, row: TarsResponsibility) => f.publisher.publish({ requestId: `auto:${row.id}:${row.revision}`, responsibilityId: row.id,
    expectedRevision: row.revision, commitMessage: "feat: show the saved card first at checkout", title: "feat: show the saved card first at checkout", source: "automatic" });

  test("a failed step keeps the result in Needs you with its reason until a retry opens the pull request", async () => {
    const f = fixture();
    const row = ready(f);
    // A result that waits to be published is the user's to confirm, before anything failed.
    expect(lane(f, row.id)).toMatchObject({ signals: [], lane: "needsYou" });
    f.repo.state.fail.create = 1;
    expect((await f.confirm(row)).record).toMatchObject({ status: "rejected", reason: "publishFailed" });
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "resultReady", publication: { state: "failed", failedStep: "pr" } });
    expect(lane(f, row.id)).toMatchObject({ lane: "needsYou", signals: [{ kind: "tars-blocked", responsibilityId: row.id, prompt: { kind: "publishFailed", reason: "publishFailed" } }] });
    expect((await f.confirm(f.responsibilities.get(row.id)!)).record).toMatchObject({ status: "applied", url: URL });
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "completed", publication: { state: "opened" } });
    expect(lane(f, row.id)).toMatchObject({ signals: [], lane: "done" });
  });

  test("an automatic publication whose base is missing on origin opens against the remote default and records the change", async () => {
    const f = fixture({ base: "int970" });
    const row = ready(f);
    const result = await automatic(f, row);
    expect(result.record).toMatchObject({ status: "applied", url: URL, source: "automatic", base: "main", sourceBase: "int970" });
    const args = f.repo.commands("pr create")[0]![1];
    expect(args).toContain("--base=main");
    expect(args.find((arg) => arg.startsWith("--body="))).toContain(tarsBaseChangeNote({ base: "main", sourceBase: "int970" }));
    expect(f.repo.commands("push").map(([, pushed]) => pushed)).toEqual([["push", "origin", `${SHA}:refs/heads/${HEAD}`]]);
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "completed", publication: { state: "opened", base: "main", sourceBase: "int970", commit: SHA } });
    expect(lane(f, row.id)).toMatchObject({ signals: [], lane: "done" });
  });

  test("a publication that failed earlier only because its base was missing succeeds on an automatic retry", async () => {
    const f = fixture({ base: "int970" });
    const row = ready(f);
    // The record an earlier version saved when it refused the replacement base.
    const failed = f.responsibilities.patch(row.id, row.revision, { publication: { agentRunId: row.agentRunId, state: "failed", failedStep: "commit", commit: null,
      branch: HEAD, base: "int970", commitMessage: "feat: show the saved card first at checkout", title: "feat: show the saved card first at checkout", url: null, number: null,
      error: "The remote base changed. Open the publication card again to confirm the current base.", reason: "stale", updatedAt: NOW } }, NOW);
    expect(lane(f, row.id)).toMatchObject({ lane: "needsYou", signals: [{ kind: "tars-blocked", prompt: { kind: "publishFailed", reason: "stale" } }] });
    expect((await automatic(f, failed)).record).toMatchObject({ status: "applied", url: URL, base: "main", sourceBase: "int970" });
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "completed", publication: { state: "opened", base: "main", sourceBase: "int970", reason: null, error: null } });
    expect(lane(f, row.id)).toMatchObject({ signals: [], lane: "done" });
  });

  test("an automatic publication refused before its first step is saved as failed, so the result asks instead of resting in Done", async () => {
    const f = fixture({ base: "int970" });
    f.repo.state.defaultBranch = null;
    const row = ready(f);
    // The workspace's base is not on origin and origin names no default branch to replace it.
    expect((await automatic(f, row)).record).toMatchObject({ status: "rejected", reason: "baseUnavailable", source: "automatic" });
    expect(f.repo.commands("push")).toHaveLength(0);
    const saved = f.responsibilities.get(row.id)!;
    expect(saved).toMatchObject({ state: "resultReady", publication: { state: "failed", failedStep: "commit", commit: null, reason: "baseUnavailable", branch: HEAD, base: "int970", agentRunId: row.agentRunId } });
    expect(lane(f, row.id)).toMatchObject({ lane: "needsYou", signals: [{ kind: "tars-blocked", prompt: { kind: "publishFailed", reason: "baseUnavailable" } }] });
    // Once origin names its default again, the retry publishes from the start against it.
    f.repo.state.defaultBranch = "main";
    expect(await f.publisher.preview({ responsibilityId: row.id })).toMatchObject({ base: "main", sourceBase: "int970", reason: null });
    expect((await f.confirm(saved, { expectedBase: "main" })).record).toMatchObject({ status: "applied", url: URL });
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "completed", publication: { state: "opened", base: "main", sourceBase: "int970" } });
    expect(lane(f, row.id)).toMatchObject({ signals: [], lane: "done" });
  });

  test("a refusal the user saw on the card they clicked changes nothing on the work", async () => {
    const f = fixture();
    const row = ready(f);
    expect((await f.confirm(row, { expectedBase: "int970" })).record).toMatchObject({ status: "rejected", reason: "stale" });
    expect(f.responsibilities.get(row.id)).toMatchObject({ revision: row.revision });
    expect(f.responsibilities.get(row.id)!.publication).toBeUndefined();
  });

  test("an observed merge of the failed commit or a cancel ends the ask", async () => {
    const f = fixture();
    const row = ready(f);
    f.repo.state.fail.create = 1;
    await f.confirm(row);
    const failed = f.responsibilities.get(row.id)!;
    expect(lane(f, row.id).lane).toBe("needsYou");
    const settled = tarsPublicationSettledByMerge(failed, { state: "MERGED", number: 12, url: URL, headRefName: HEAD, headRefOid: SHA, baseRefName: "main", isCrossRepository: false }, NOW)!;
    const merged = f.responsibilities.patch(failed.id, failed.revision, settled, NOW);
    expect(merged).toMatchObject({ state: "completed", publication: { state: "opened", watch: { stopped: "merged" } } });
    expect(lane(f, row.id)).toMatchObject({ signals: [], lane: "done" });
    const other = ready(f);
    f.repo.state.existing = null; f.repo.state.fail.create = 1;
    await f.confirm(other);
    expect(lane(f, other.id).lane).toBe("needsYou");
    const current = f.responsibilities.get(other.id)!;
    f.responsibilities.patch(current.id, current.revision, { state: "cancelled" }, NOW);
    expect(lane(f, other.id)).toMatchObject({ signals: [], lane: "done" });
  });
});
