import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createTarsMerger, admitTarsMerge, TarsMergeRejection } from "../electron/host-service/tars-merge";
import { createTarsPrWatcher } from "../electron/host-service/tars-pr-watch";
import type { TarsCommandResult, TarsPublishRunner } from "../electron/host-service/tars-publish";
import { applyTarsDecision, confirmTarsProposal, type TarsDecisionPorts } from "../electron/host-service/tars-decisions";
import { tarsFollowUpRefusal } from "../electron/host-service/tars-follow-up-admission";
import { parseTarsDecisionOutput } from "../electron/main/tars-planner";
import { TarsConversationStore } from "../electron/persistence/tars-conversation-store";
import { TarsStore } from "../electron/persistence/tars-store";
import { tarsReceiptRefusalKey, tarsReceiptStatusKey } from "../src/components/tars/TarsReceiptRow";
import en from "../src/locales/en/shell.json";
import ko from "../src/locales/ko/shell.json";
import { TARS_UNAVAILABLE_ACTIONS, type TarsAutonomyLevel } from "../src/lib/tars/autonomy";
import { TarsDecisionSchema, type TarsDecisionAction, type TarsMessageOrigin } from "../src/lib/tars/conversation";
import { isIrreversibleOption, projectTarsDecisions } from "../src/lib/tars/decisions";
import { TarsMergeReasonSchema, type TarsMergeMode } from "../src/lib/tars/merge";
import type { TarsPublication } from "../src/lib/tars/publication";
import type { TarsResponsibility } from "../src/lib/tars/types";

const BEFORE = "2026-11-04T23:00:00.000Z";
const NOW = "2026-11-05T00:00:00.000Z";
const LATER = "2026-11-05T01:00:00.000Z";
const HEAD = "feat/checkout-saved-card-3fa9c1";
const SHA = "f00ba12f00ba12f00ba12f00ba12f00ba12f00ba";
const OTHER_SHA = "b".repeat(40);
const databases: Database[] = [];
afterEach(() => { for (const database of databases.splice(0)) database.close(); });

let repositories = 0;

/** A scripted stand-in for `gh` and `git`: it records every argument array and answers from one pull request's state. No network is reached. */
function fakeGitHub() {
  // The SCM functions cache merge settings per repository, so every fixture has its own.
  const url = `https://github.com/example/web-${repositories++}/pull/12`;
  const state = {
    pr: { number: 12, title: "feat: show the saved card first", state: "OPEN" as "OPEN" | "CLOSED" | "MERGED", isDraft: false, url, reviewDecision: "",
      mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", mergedAt: null as string | null, baseRefName: "main", headRefName: HEAD, headRefOid: SHA, isCrossRepository: false,
      statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }] as Array<{ name: string; status: string; conclusion: string | null }> },
    gh: "ok" as "ok" | "signedOut",
    autoMergeAllowed: true,
    /** How GitHub answers `gh pr merge --auto`. */
    queue: "ok" as "ok" | "clean" | "unsupported" | "fail",
    beforeCleanRefusal: undefined as (() => void) | undefined,
    failMerge: null as string | null,
    failReady: false,
  };
  const calls: Array<[string, string[]]> = [];
  const ok = (stdout = ""): TarsCommandResult => ({ ok: true, code: 0, stdout, stderr: "" });
  const no = (stderr: string): TarsCommandResult => ({ ok: false, code: 1, stdout: "", stderr });
  const run: TarsPublishRunner = async (command, args) => {
    calls.push([command, [...args]]);
    if (command !== "gh") return no(`unexpected ${command} ${args.join(" ")}`);
    if (state.gh === "signedOut") return no("You are not logged into any GitHub hosts. Run gh auth login to authenticate.");
    if (args[0] === "auth") return ok("Logged in to github.com");
    if (args[0] === "api") return ok(JSON.stringify({ allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: true, allow_auto_merge: state.autoMergeAllowed }));
    if (args[0] === "pr" && args[1] === "view") return ok(JSON.stringify(state.pr));
    if (args[0] === "pr" && args[1] === "ready") {
      if (state.failReady) return no("GraphQL: Resource not accessible");
      state.pr.isDraft = false;
      return ok();
    }
    if (args[0] === "pr" && args[1] === "merge" && args.includes("--auto")) {
      if (state.queue === "clean") {
        state.beforeCleanRefusal?.();
        return no("GraphQL: Pull request Pull request is in clean status (enablePullRequestAutoMerge)");
      }
      if (state.queue === "unsupported") return no("GraphQL: Auto merge is not allowed for this repository (enablePullRequestAutoMerge)");
      return state.queue === "fail" ? no("GraphQL: Something went wrong") : ok();
    }
    if (args[0] === "pr" && args[1] === "merge") {
      if (state.failMerge) return no(state.failMerge);
      state.pr.state = "MERGED"; state.pr.mergedAt = LATER;
      return ok();
    }
    return no(`unexpected gh ${args.join(" ")}`);
  };
  const named = (name: string) => calls.filter(([command, args]) => command === "gh" && `${args[0]} ${args[1]}` === name).map(([, args]) => args);
  return { url, state, calls, run, named,
    merges: () => named("pr merge").filter((args) => !args.includes("--auto")), queued: () => named("pr merge").filter((args) => args.includes("--auto")) };
}

let sequence = 0;

function fixture() {
  const database = new Database(":memory:"); databases.push(database);
  const responsibilities = new TarsStore(database);
  const conversations = new TarsConversationStore(database);
  const github = fakeGitHub();
  const errors: unknown[] = [];
  const mergerPorts = { responsibilities, conversations, run: github.run, now: () => LATER, wait: async () => {}, onError: (error: unknown) => { errors.push(error); },
    resolveWorkspace: async () => ({ path: "/tmp/exec-checkout", base: "main", repositoryName: "web" }) };
  const merger = createTarsMerger(mergerPorts);
  const publication = (patch: Partial<TarsPublication> = {}): TarsPublication => ({ state: "opened", failedStep: null, commit: SHA, branch: HEAD, base: "main",
    commitMessage: "feat: show the saved card first", title: "feat: show the saved card first", url: github.url, number: 12, error: null, reason: null, updatedAt: BEFORE, ...patch });
  /** Work whose verified result Tars published as an open pull request. A merge goal still waits on the merge; a pull request goal completed. */
  const published = (options: { completionGoal?: "pullRequest" | "merge"; publication?: Partial<TarsPublication> | null; state?: TarsResponsibility["state"] } = {}) => {
    const completionGoal = options.completionGoal ?? "pullRequest";
    const created = responsibilities.create({ completionGoal, requestId: `work-${sequence++}`, title: "Show the saved card first at checkout", instruction: "Do the work.",
      acceptanceCriteria: ["Checkout shows the saved card first."], workspaceId: "source", repositoryPath: "/tmp/web", providerId: "codex", branchName: HEAD }, BEFORE);
    const runId = `run-${created.id}`;
    // A new run clears the earlier verification in the store, so the run is saved first and its verified result after.
    const started = responsibilities.patch(created.id, created.revision, { taskId: `tars-${created.id}`, executionWorkspaceId: "exec-checkout", agentRunId: runId }, BEFORE);
    return responsibilities.patch(started.id, started.revision, { state: options.state ?? (completionGoal === "merge" ? "resultReady" : "completed"), detail: null,
      resultVerifiedRunId: runId, ...(options.publication === null ? {} : { publication: publication({ agentRunId: runId, ...options.publication }) }) }, BEFORE);
  };
  const ports: TarsDecisionPorts = { conversations, responsibilities, readRegistry: () => [], requestTick: () => {},
    control: () => { throw new Error("no control"); }, merge: merger, now: () => LATER };
  /** A saved reply with these actions, as the user's own message or an automatic follow-up, admitted by the host. */
  const words = (actions: TarsDecisionAction[], options: { origin?: TarsMessageOrigin; autonomy?: TarsAutonomyLevel; neverDo?: string[] } = {}) => {
    conversations.configure({ providerId: "codex", model: "m", maxTurns: 5, autonomy: options.autonomy ?? "balanced", ...(options.neverDo ? { neverDo: options.neverDo } : {}) });
    const queued = conversations.create({ requestId: `${options.origin ? "followup" : "message"}-${sequence++}`, text: "Merge it." }, NOW, 32, options.origin);
    const claimed = conversations.claim(queued.id, queued.revision, NOW);
    const message = conversations.answer(claimed.id, claimed.revision, { reply: "On it.", actions }, NOW);
    return { message, apply: () => applyTarsDecision({ messageId: message.id, expectedRevision: message.revision }, ports),
      confirm: (actionIndex = 0) => confirmTarsProposal({ messageId: message.id, actionIndex }, ports) };
  };
  const merge = (row: TarsResponsibility, mode: TarsMergeMode = "merge", expectedRevision = row.revision): TarsDecisionAction =>
    ({ kind: "merge", responsibilityId: row.id, expectedRevision, mode });
  const followUp = (row: TarsResponsibility): TarsMessageOrigin => ({ kind: "followUp", reason: "resultReady", eventKey: `ready:${row.id}:${sequence++}`,
    responsibilityId: row.id, observedRevision: row.revision, summary: "Execution verified." });
  const watcher = createTarsPrWatcher({ run: github.run, resolveWorkspace: mergerPorts.resolveWorkspace, now: () => LATER, responsibilities, conversations });
  return { database, responsibilities, conversations, github, merger, ports, published, publication, words, merge, followUp, watcher, errors };
}

describe("Tars merges a pull request the user asked it to merge", () => {
  test("the user's merge applies: the existing SCM merge runs on the published pull request at the published commit, and the work completes only when the merge is observed", async () => {
    const f = fixture();
    const row = f.published({ completionGoal: "merge" });
    const { apply } = f.words([f.merge(row)]);
    const [receipt] = await apply();
    expect(receipt).toMatchObject({ status: "applied", responsibilityId: row.id, reason: null, error: null });
    // One merge, by URL, with the repository's default method, pinned to the commit Tars published.
    expect(f.github.merges()).toEqual([["pr", "merge", f.github.url, "--squash", "--match-head-commit", SHA]]);
    const written = f.github.calls.flatMap(([, args]) => args);
    for (const forbidden of ["--admin", "--delete-branch", "--force", "push"]) expect(written).not.toContain(forbidden);
    expect(f.github.calls.filter(([command]) => command === "git")).toEqual([]);
    // The merge path changes no work state: the result still waits, and its watch reads GitHub again from now.
    const after = f.responsibilities.get(row.id)!;
    expect(after.state).toBe("resultReady");
    expect(after.publication).toMatchObject({ state: "opened", commit: SHA, watch: { stopped: null, polls: 0, nextAt: LATER } });
    // The existing observed-merge path completes the merge goal.
    await f.watcher.tick();
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "completed", publication: { watch: { stopped: "merged" } } });
    // A repeated admission returns the same receipt and merges nothing again.
    expect((await apply())[0]).toMatchObject({ status: "applied" });
    expect(f.github.merges()).toHaveLength(1);
    expect(f.errors).toEqual([]);
  });

  test("a pull request goal's completed work is merged the same way, and stays completed", async () => {
    const f = fixture();
    const row = f.published();
    expect((await f.words([f.merge(row)], { autonomy: "handsOff" }).apply())[0]).toMatchObject({ status: "applied", responsibilityId: row.id });
    expect(f.github.merges()).toHaveLength(1);
    expect(f.responsibilities.get(row.id)!.state).toBe("completed");
  });

  test("a draft pull request is marked ready for review before it is merged", async () => {
    const f = fixture();
    const row = f.published();
    f.github.state.pr.isDraft = true; f.github.state.pr.mergeStateStatus = "DRAFT";
    const original = f.github.run;
    // GitHub reports a ready pull request clean once it is no longer a draft.
    f.ports.merge = createTarsMerger({ responsibilities: f.responsibilities, conversations: f.conversations, wait: async () => {}, now: () => LATER,
      resolveWorkspace: async () => null, run: async (command, args, cwd) => {
        const result = await original(command, args, cwd);
        if (args[0] === "pr" && args[1] === "ready") f.github.state.pr.mergeStateStatus = "CLEAN";
        return result;
      } });
    expect((await f.words([f.merge(row)]).apply())[0]).toMatchObject({ status: "applied" });
    const order = f.github.calls.map(([, args]) => `${args[0]} ${args[1]}`).filter((name) => name === "pr ready" || name === "pr merge");
    expect(order).toEqual(["pr ready", "pr merge"]);
    expect(f.github.named("pr ready")).toEqual([["pr", "ready", f.github.url]]);
  });

  test("a draft that cannot be marked ready is not merged", async () => {
    const f = fixture();
    const row = f.published();
    f.github.state.pr.isDraft = true; f.github.state.failReady = true;
    expect((await f.words([f.merge(row)]).apply())[0]).toMatchObject({ status: "rejected", reason: "mergeFailed" });
    expect(f.github.named("pr merge")).toEqual([]);
  });

  test("at careful the merge waits on a card; confirming it merges exactly once", async () => {
    const f = fixture();
    const row = f.published();
    const request = f.words([f.merge(row)], { autonomy: "careful" });
    const [receipt] = await request.apply();
    expect(receipt).toMatchObject({ status: "proposed", responsibilityId: null });
    expect(f.github.calls).toEqual([]);
    const [first, second] = await Promise.all([request.confirm(), request.confirm()]);
    expect(first).toMatchObject({ status: "applied", responsibilityId: row.id });
    expect(second).toMatchObject({ status: "applied", responsibilityId: row.id });
    expect(await request.confirm()).toMatchObject({ status: "applied" });
    expect(f.github.merges()).toHaveLength(1);
  });

  test("one of the user's never-do rules that names merging holds even their own request, with the rule on the card", async () => {
    const f = fixture();
    const row = f.published();
    const [receipt] = await f.words([f.merge(row)], { autonomy: "handsOff", neverDo: ["Never merge without asking me"] }).apply();
    expect(receipt).toMatchObject({ status: "proposed", matchedRules: [{ rule: "Never merge without asking me", why: "action", value: "merge" }] });
    expect(f.github.named("pr merge")).toEqual([]);
  });
});

describe("Tars refuses a merge it cannot stand behind, with the reason", () => {
  test("no pull request, a closed one, a moved head and a stale revision are refused with distinct reasons and merge nothing", async () => {
    const reasons: string[] = [];
    {
      const f = fixture();
      const row = f.published({ publication: null });
      const [receipt] = await f.words([f.merge(row)]).apply();
      expect(receipt).toMatchObject({ status: "rejected", reason: "noPullRequest", responsibilityId: null });
      expect(f.github.calls).toEqual([]);
      reasons.push(receipt!.reason!);
    }
    {
      const f = fixture();
      const row = f.published();
      f.github.state.pr.state = "CLOSED";
      const [receipt] = await f.words([f.merge(row)]).apply();
      expect(receipt).toMatchObject({ status: "rejected", reason: "pullRequestClosed" });
      expect(f.github.named("pr merge")).toEqual([]);
      reasons.push(receipt!.reason!);
    }
    {
      const f = fixture();
      const row = f.published();
      // Someone pushed to the branch after Tars published: the pull request is no longer the commit Stave verified.
      f.github.state.pr.headRefOid = OTHER_SHA;
      const [receipt] = await f.words([f.merge(row)]).apply();
      expect(receipt).toMatchObject({ status: "rejected", reason: "headMoved" });
      expect(receipt!.error).toContain(SHA.slice(0, 12));
      expect(f.github.named("pr merge")).toEqual([]);
      reasons.push(receipt!.reason!);
    }
    {
      const f = fixture();
      // The publication was rewritten after the request was made: what was asked about is no longer what is published.
      const row = f.published({ publication: { updatedAt: LATER } });
      const [receipt] = await f.words([f.merge(row, "merge", row.revision - 1)]).apply();
      expect(receipt).toMatchObject({ status: "rejected", reason: "stale" });
      expect(f.github.calls).toEqual([]);
      reasons.push(receipt!.reason!);
    }
    expect(new Set(reasons).size).toBe(4);
  });

  test("an already merged pull request, unended work, an unpublished newer result and work under way are refused before any command", async () => {
    const f = fixture();
    const merged = f.published({ publication: { watch: { startedAt: BEFORE, nextAt: BEFORE, polls: 3, stopped: "merged", fixRounds: 0 } } });
    const running = f.published({ state: "running" });
    const cancelled = f.published({ state: "cancelled" });
    const superseded = f.published({ publication: { agentRunId: "run-earlier" } });
    const failed = f.published({ publication: { state: "failed", failedStep: "pr", error: "gh pr create failed.", reason: "publishFailed", url: null, number: null } });
    const pending = f.published();
    const continuing = f.responsibilities.patch(pending.id, pending.revision, { executionPending: true }, BEFORE);
    const cases: Array<[TarsResponsibility, string]> = [[merged, "alreadyMerged"], [running, "notCompleted"], [cancelled, "notCompleted"],
      [superseded, "resultNotPublished"], [failed, "noPullRequest"], [continuing, "inProgress"]];
    for (const [row, reason] of cases) expect((await f.words([f.merge(row)]).apply())[0]).toMatchObject({ status: "rejected", reason });
    expect((await f.words([{ kind: "merge", responsibilityId: "missing", expectedRevision: 1, mode: "merge" }]).apply())[0]).toMatchObject({ status: "rejected", reason: "notOwned" });
    expect(f.github.calls).toEqual([]);
  });

  test("a merge GitHub already made elsewhere reads as already merged, not as a failure to retry", async () => {
    const f = fixture();
    const row = f.published();
    f.github.state.pr.state = "MERGED";
    expect((await f.words([f.merge(row)]).apply())[0]).toMatchObject({ status: "rejected", reason: "alreadyMerged" });
    expect(f.github.named("pr merge")).toEqual([]);
  });

  test("the pull request watch's own saves move the revision without making the merge stale", async () => {
    const f = fixture();
    const row = f.published({ completionGoal: "merge" });
    // What the watch does every few minutes: it saves the checks it read and bumps the work's revision.
    const watched = f.responsibilities.patch(row.id, row.revision, { publication: { ...row.publication!,
      checks: { state: "passed", failing: [], checkedAt: NOW, headSha: SHA }, watch: { startedAt: BEFORE, nextAt: LATER, polls: 4, stopped: null, fixRounds: 0 } } }, LATER);
    expect(watched.revision).toBeGreaterThan(row.revision);
    expect((await f.words([f.merge(row)]).apply())[0]).toMatchObject({ status: "applied" });
    expect(f.github.merges()).toHaveLength(1);
    // The same moved revision is stale once the publication itself was written after the request.
    expect(() => admitTarsMerge({ ...watched, publication: { ...watched.publication!, updatedAt: LATER } }, { expectedRevision: row.revision, requestedAt: NOW }))
      .toThrow(TarsMergeRejection);
  });

  test("merging now requires GitHub to report the pull request mergeable; a failing or running check is never bypassed", async () => {
    const cases: Array<[(pr: ReturnType<typeof fakeGitHub>["state"]["pr"]) => void, string]> = [
      [(pr) => { pr.mergeable = "CONFLICTING"; pr.mergeStateStatus = "DIRTY"; }, "notMergeable"],
      [(pr) => { pr.mergeStateStatus = "BLOCKED"; }, "notMergeable"],
      [(pr) => { pr.mergeStateStatus = "BEHIND"; }, "notMergeable"],
      [(pr) => { pr.mergeable = "UNKNOWN"; pr.mergeStateStatus = "UNKNOWN"; }, "notMergeable"],
      [(pr) => { pr.statusCheckRollup = [{ name: "ci", status: "COMPLETED", conclusion: "FAILURE" }]; pr.mergeStateStatus = "UNSTABLE"; }, "checksNotPassed"],
      [(pr) => { pr.statusCheckRollup = [{ name: "ci", status: "IN_PROGRESS", conclusion: null }]; pr.mergeStateStatus = "UNSTABLE"; }, "checksNotPassed"],
    ];
    for (const [arrange, reason] of cases) {
      const f = fixture();
      const row = f.published();
      arrange(f.github.state.pr);
      const [receipt] = await f.words([f.merge(row)], { autonomy: "handsOff" }).apply();
      expect(receipt).toMatchObject({ status: "rejected", reason });
      expect(f.github.named("pr merge")).toEqual([]);
      expect(f.responsibilities.get(row.id)).toEqual(row);
    }
  });

  test("a merge GitHub refuses leaves the work exactly as it was and surfaces GitHub's reason", async () => {
    const f = fixture();
    const row = f.published({ completionGoal: "merge" });
    f.github.state.failMerge = "GraphQL: Pull request is not mergeable: the merge commit cannot be cleanly created. (mergePullRequest)";
    const [receipt] = await f.words([f.merge(row)]).apply();
    expect(receipt).toMatchObject({ status: "rejected", reason: "mergeFailed", responsibilityId: null });
    expect(receipt!.error).toContain("the merge commit cannot be cleanly created");
    // Same state, same revision, same publication: nothing was saved on the work.
    expect(f.responsibilities.get(row.id)).toEqual(row);
    await f.watcher.tick();
    expect(f.responsibilities.get(row.id)!.state).toBe("resultReady");
    // The same refusal on a card the user confirmed settles that card with the reason.
    const held = f.words([f.merge(row)], { autonomy: "careful" });
    await held.apply();
    expect(await held.confirm()).toMatchObject({ status: "rejected", reason: "mergeFailed" });
  });

  test("a signed-out GitHub CLI is its own reason", async () => {
    const f = fixture();
    const row = f.published();
    f.github.state.gh = "signedOut";
    // A different workspace path: the SCM functions remember a successful sign-in check per directory.
    f.ports.merge = createTarsMerger({ responsibilities: f.responsibilities, conversations: f.conversations, run: f.github.run,
      resolveWorkspace: async () => ({ path: "/tmp/exec-signed-out", base: "main", repositoryName: "web" }) });
    expect((await f.words([f.merge(row)]).apply())[0]).toMatchObject({ status: "rejected", reason: "ghUnavailable" });
    expect(f.github.named("pr merge")).toEqual([]);
  });

  test("a host without the merge path refuses instead of leaving the action pending", async () => {
    const f = fixture();
    const row = f.published();
    delete f.ports.merge;
    expect((await f.words([f.merge(row)]).apply())[0]).toMatchObject({ status: "rejected", reason: "unknown" });
  });
});

describe("an automatic follow-up never merges on its own", () => {
  test("its merge becomes a confirmation card at every level and calls no merge; only the user's confirmation merges", async () => {
    for (const autonomy of ["careful", "balanced", "handsOff"] as const) for (const completionGoal of ["pullRequest", "merge"] as const) {
      const f = fixture();
      const row = f.published({ completionGoal });
      const origin = f.followUp(row);
      const action = f.merge(row);
      expect(tarsFollowUpRefusal(action, origin, f.responsibilities)).toBeNull();
      const request = f.words([action], { origin, autonomy });
      const [receipt] = await request.apply();
      expect(receipt).toMatchObject({ status: "proposed", responsibilityId: null, reason: null });
      expect(f.github.calls).toEqual([]);
      if (autonomy !== "handsOff" || completionGoal !== "merge") continue;
      expect(await request.confirm()).toMatchObject({ status: "applied", responsibilityId: row.id });
      expect(f.github.merges()).toHaveLength(1);
    }
  });

  test("its auto-merge applies only for a merge goal at the highest level; everywhere else it waits on a card", async () => {
    for (const autonomy of ["careful", "balanced", "handsOff"] as const) for (const completionGoal of ["pullRequest", "merge"] as const) {
      const f = fixture();
      const row = f.published({ completionGoal });
      const applies = autonomy === "handsOff" && completionGoal === "merge";
      const [receipt] = await f.words([f.merge(row, "autoMerge")], { origin: f.followUp(row), autonomy }).apply();
      expect(receipt).toMatchObject(applies ? { status: "applied", responsibilityId: row.id } : { status: "proposed", responsibilityId: null });
      expect(f.github.queued()).toEqual(applies ? [["pr", "merge", f.github.url, "--auto", "--squash", "--match-head-commit", SHA]] : []);
      // Queuing a merge is never a merge: nothing merged now, and the work is as it was.
      expect(f.github.merges()).toEqual([]);
      expect(f.responsibilities.get(row.id)!.state).toBe(row.state);
    }
  });

  test.each(["merge", "autoMerge"] as const)("a followed result needs confirmation for %s", async mode => {
    const f = fixture();
    const published = f.published({ completionGoal: "merge" });
    const row = f.responsibilities.patch(published.id, published.revision, { followedRunId: published.agentRunId }, NOW);
    const origin = mode === "autoMerge" ? f.followUp(row) : undefined;
    const request = f.words([f.merge(row, mode)], { autonomy: "handsOff", origin });
    expect((await request.apply())[0]).toMatchObject({ status: "proposed" });
    expect(f.github.calls).toEqual([]);
    expect(await request.confirm()).toMatchObject({ status: "applied", responsibilityId: row.id });
    expect(mode === "autoMerge" ? f.github.queued() : f.github.merges()).toHaveLength(1);
  });

  test("a follow-up cannot merge another work's pull request, and a re-ask cannot act at all", async () => {
    const f = fixture();
    const row = f.published({ completionGoal: "merge" });
    const other = f.published({ completionGoal: "merge" });
    expect((await f.words([f.merge(other, "autoMerge")], { origin: f.followUp(row), autonomy: "handsOff" }).apply())[0])
      .toMatchObject({ status: "rejected", reason: "notByFollowUp" });
    const reask: TarsMessageOrigin = { kind: "reask", decisionId: "ask:m:0", reason: "targetMoved", summary: "Earlier question." };
    expect((await f.words([f.merge(row, "autoMerge")], { origin: reask, autonomy: "handsOff" }).apply())[0]).toMatchObject({ status: "rejected", reason: "notByFollowUp" });
    expect(f.github.calls).toEqual([]);
  });
});

describe("Tars turns on auto-merge", () => {
  test("the user's auto-merge queues the merge on GitHub at the published commit and leaves the work for the watch to complete", async () => {
    const f = fixture();
    const row = f.published({ completionGoal: "merge" });
    f.github.state.pr.statusCheckRollup = [{ name: "ci", status: "IN_PROGRESS", conclusion: null }];
    f.github.state.pr.mergeStateStatus = "BLOCKED";
    expect((await f.words([f.merge(row, "autoMerge")]).apply())[0]).toMatchObject({ status: "applied", responsibilityId: row.id });
    expect(f.github.queued()).toEqual([["pr", "merge", f.github.url, "--auto", "--squash", "--match-head-commit", SHA]]);
    expect(f.github.merges()).toEqual([]);
    expect(f.responsibilities.get(row.id)).toMatchObject({ state: "resultReady", publication: { watch: { stopped: null } } });
    // Still open on GitHub: the watch records nothing final. Once GitHub merges it, the watch completes the work.
    await f.watcher.tick();
    expect(f.responsibilities.get(row.id)!.state).toBe("resultReady");
    f.github.state.pr.state = "MERGED";
    const current = f.responsibilities.get(row.id)!;
    f.responsibilities.patch(current.id, current.revision, { publication: { ...current.publication!, watch: { ...current.publication!.watch!, nextAt: BEFORE } } }, LATER);
    await f.watcher.tick();
    expect(f.responsibilities.get(row.id)!.state).toBe("completed");
  });

  test("with nothing left to wait for, GitHub refuses to queue and the pull request merges now under the merge-now guards", async () => {
    const f = fixture();
    const row = f.published();
    f.github.state.queue = "clean";
    expect((await f.words([f.merge(row, "autoMerge")]).apply())[0]).toMatchObject({ status: "applied" });
    expect(f.github.merges()).toEqual([["pr", "merge", f.github.url, "--squash", "--match-head-commit", SHA]]);
  });

  test.each(["headMoved", "checksNotPassed"] as const)("the immediate fallback refuses changed PR state: %s", async (reason) => {
    const f = fixture();
    const row = f.published();
    f.github.state.queue = "clean";
    f.github.state.beforeCleanRefusal = () => {
      if (reason === "headMoved") f.github.state.pr.baseRefName = "release";
      else f.github.state.pr.statusCheckRollup = [{ name: "ci", status: "IN_PROGRESS", conclusion: null }];
    };
    expect((await f.words([f.merge(row, "autoMerge")]).apply())[0]).toMatchObject({ status: "rejected", reason });
    expect(f.github.queued()).toHaveLength(1);
    expect(f.github.merges()).toEqual([]);
  });

  test("a repository without auto-merge, and a GitHub failure, are refused with their reasons", async () => {
    const off = fixture();
    off.github.state.autoMergeAllowed = false;
    const row = off.published();
    expect((await off.words([off.merge(row, "autoMerge")]).apply())[0]).toMatchObject({ status: "rejected", reason: "autoMergeUnavailable" });
    expect(off.github.named("pr merge")).toEqual([]);
    const unsupported = fixture();
    unsupported.github.state.queue = "unsupported";
    expect((await unsupported.words([unsupported.merge(unsupported.published(), "autoMerge")]).apply())[0]).toMatchObject({ status: "rejected", reason: "autoMergeUnavailable" });
    const failing = fixture();
    failing.github.state.queue = "fail";
    const failed = failing.published();
    const [receipt] = await failing.words([failing.merge(failed, "autoMerge")]).apply();
    expect(receipt).toMatchObject({ status: "rejected", reason: "mergeFailed" });
    expect(receipt!.error).toContain("Something went wrong");
    expect(failing.responsibilities.get(failed.id)).toEqual(failed);
  });
});

describe("the merge action in the planner, the card and the records", () => {
  test("the planner may return one merge with a known mode; another or a malformed one is dropped and the reply kept", () => {
    const action = { kind: "merge", responsibilityId: "r", expectedRevision: 3, mode: "autoMerge" };
    expect(parseTarsDecisionOutput(JSON.stringify({ reply: "Queued.", actions: [action] })).actions).toEqual([action]);
    expect(parseTarsDecisionOutput(JSON.stringify({ reply: "x", actions: [action, { ...action, mode: "merge" }] })))
      .toMatchObject({ reply: "x", actions: [action], dropped: [{ index: 1, kind: "merge", reason: "overLimit" }] });
    for (const invalid of [{ ...action, mode: "admin" }, { ...action, mode: undefined }, { ...action, method: "rebase" }, { ...action, prUrl: "https://github.com/a/b/pull/1" }])
      expect(parseTarsDecisionOutput(JSON.stringify({ reply: "x", actions: [invalid] }))).toMatchObject({ reply: "x", actions: [], dropped: [{ index: 0, kind: "merge", reason: "invalid" }] });
    expect(TarsDecisionSchema.safeParse({ reply: "x", actions: [action, action] }).success).toBe(false);
    // Merging is no longer something Tars has no action for.
    expect(TARS_UNAVAILABLE_ACTIONS as readonly string[]).not.toContain("merge");
  });

  test("a held merge is a confirmation card that is never the Enter default, survives the watch's saves and closes once the pull request merged", async () => {
    const f = fixture();
    const row = f.published({ completionGoal: "merge" });
    const { message, apply } = f.words([f.merge(row)], { autonomy: "careful" });
    const receipts = await apply();
    const project = () => projectTarsDecisions({ messages: [f.conversations.get(message.id)!], receipts, records: [], answers: [], activity: [],
      responsibilities: f.responsibilities.snapshot().responsibilities });
    const [view] = project();
    expect(view).toMatchObject({ kind: "confirm", state: "waiting", checked: true, recommended: null, targets: [{ responsibilityId: row.id }] });
    expect(view!.options[0]).toMatchObject({ kind: "proposal", action: { kind: "merge", mode: "merge" } });
    expect(isIrreversibleOption(view!.options[0]!)).toBe(true);
    const watched = f.responsibilities.patch(row.id, row.revision, { publication: { ...row.publication!,
      watch: { startedAt: BEFORE, nextAt: LATER, polls: 2, stopped: null, fixRounds: 0 } } }, LATER);
    expect(project()[0]).toMatchObject({ state: "waiting" });
    f.responsibilities.patch(watched.id, watched.revision, { publication: { ...watched.publication!, watch: { ...watched.publication!.watch!, stopped: "merged" } } }, LATER);
    expect(project()[0]).toMatchObject({ state: "retired", why: "settled" });
  });

  test("every merge receipt reads in both languages: what it did, and why it was refused", async () => {
    const f = fixture();
    const row = f.published();
    const [applied] = await f.words([f.merge(row)]).apply();
    expect(tarsReceiptStatusKey(applied!)).toBe("shell:tars.conversation.receipts.appliedAction.merge");
    expect(tarsReceiptStatusKey({ status: "applied", action: { kind: "merge", responsibilityId: row.id, expectedRevision: 1, mode: "autoMerge" } }))
      .toBe("shell:tars.conversation.receipts.appliedAction.autoMerge");
    const [refused] = await f.words([f.merge(row)]).apply();
    expect(refused).toMatchObject({ status: "rejected", reason: "alreadyMerged" });
    expect(tarsReceiptRefusalKey(refused!)).toBe("shell:tars.merge.reason.alreadyMerged");
    for (const locale of [en, ko]) {
      const tars = locale.tars as unknown as { merge: { reason: Record<string, string> }; record: Record<string, unknown>; conversation: { receipts: { appliedAction: Record<string, string> } };
        autonomy: { action: Record<string, string>; unavailable: Record<string, string>; proposal: Record<"title" | "effect" | "subject" | "action", Record<string, string>> } };
      for (const reason of TarsMergeReasonSchema.options) expect(tars.merge.reason[reason]).toBeTruthy();
      for (const mode of ["merge", "autoMerge"]) {
        expect(tars.record[mode]).toBeTruthy();
        expect(tars.conversation.receipts.appliedAction[mode]).toBeTruthy();
        expect(tars.autonomy.action[mode]).toBeTruthy();
        for (const part of ["title", "effect", "subject", "action"] as const) expect(tars.autonomy.proposal[part][mode]).toBeTruthy();
      }
      expect(tars.autonomy.unavailable.merge).toBeUndefined();
    }
  });
});
