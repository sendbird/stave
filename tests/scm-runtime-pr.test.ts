import { describe, expect, test } from "bun:test";
import { ensureGhAuth, invalidateGhAuthCache } from "../electron/host-service/gh-auth";
import {
  buildAutoMergePullRequestArgs,
  buildMergePullRequestArgs,
  classifyAutoMergeFailure,
  createScmPullRequest,
  fetchGitHubPrStatus,
  isPullRequestBranchAlreadyCurrent,
  isTerminalPullRequestSuperseded,
  mergeScmPr,
  parseExistingPullRequestUrl,
  pickAllowedMergeMethod,
  setScmPrReady,
  summarizePrChecks,
  updateScmPrBranch,
} from "../electron/host-service/scm-runtime";
import { describePrChecks, formatPrChecksCount } from "../src/lib/pr-status";

type Runner = NonNullable<Parameters<typeof mergeScmPr>[0]["runCommand"]>;
type RunnerResult = Awaited<ReturnType<Runner>>;

function ok(stdout = ""): RunnerResult {
  return { ok: true, code: 0, stdout, stderr: "" };
}

function fail(stderr: string, code = 1): RunnerResult {
  return { ok: false, code, stdout: "", stderr };
}

/** Routes each spawned command to a scripted result and records the calls. */
function scriptedRunner(
  script: (command: string, commandArgs: string[]) => RunnerResult | undefined,
) {
  const calls: string[] = [];
  const run: Runner = async (args) => {
    const line = [args.command, ...(args.commandArgs ?? [])].join(" ");
    calls.push(line);
    const result = script(args.command, args.commandArgs ?? []);
    return result ?? fail(`unexpected command: ${line}`);
  };
  return { run, calls };
}

const REPO_SETTINGS = JSON.stringify({
  allow_squash_merge: true,
  allow_merge_commit: false,
  allow_rebase_merge: true,
  allow_auto_merge: true,
});

describe("Create PR SCM runtime", () => {
  test("stack child updates address the selected PR and leave another checkout alone", async () => {
    invalidateGhAuthCache();
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok();
      if (command === "gh" && args[1] === "view") return ok(JSON.stringify({ headRefName: "child", baseRefName: "main" }));
      if (command === "gh" && args[1] === "update-branch") return ok();
      if (command === "git" && args[0] === "rev-parse") return ok("another-branch\n");
    });
    const result = await updateScmPrBranch({ cwd: "/tmp/stack-target-test", targetPrNumber: 42, runCommand: run });
    expect(result.ok).toBe(true);
    expect(calls).toContain("gh pr view 42 --json headRefName,baseRefName");
    expect(calls).toContain("gh pr update-branch 42");
    expect(calls.some(call => /git (checkout|merge|push|reset)/.test(call))).toBe(false);
  });
  test("builds a concrete auto-merge command", () => {
    expect(buildAutoMergePullRequestArgs("squash")).toEqual(["pr", "merge", "--auto", "--squash", "--delete-branch"]);
  });

  test("direct merge carries an explicit strategy and never deletes the local branch", () => {
    // `gh pr merge --delete-branch` checks out the base branch after merging;
    // in a linked worktree that fails and turns a successful merge into a
    // non-zero exit, so the direct merge must not ask gh to clean up.
    expect(buildMergePullRequestArgs("merge")).toEqual(["pr", "merge", "--merge"]);
    expect(buildMergePullRequestArgs()).toEqual(["pr", "merge", "--squash"]);
    expect(buildMergePullRequestArgs("squash", { matchHeadCommit: "abc123" })).toEqual([
      "pr",
      "merge",
      "--squash",
      "--match-head-commit",
      "abc123",
    ]);
  });

  test("resolves the merge method against repository settings", () => {
    expect(pickAllowedMergeMethod({ method: "rebase" })).toBe("rebase");
    expect(pickAllowedMergeMethod({ method: "default" })).toBe("squash");
    expect(pickAllowedMergeMethod({})).toBe("squash");
    expect(
      pickAllowedMergeMethod({
        method: "default",
        settings: { squashMergeAllowed: false, mergeCommitAllowed: true, rebaseMergeAllowed: true },
      }),
    ).toBe("merge");
    // An explicit choice the repository forbids would only make GitHub reject
    // the merge, so it is remapped to the first allowed method.
    expect(
      pickAllowedMergeMethod({
        method: "squash",
        settings: { squashMergeAllowed: false, mergeCommitAllowed: true, rebaseMergeAllowed: true },
      }),
    ).toBe("merge");
  });

  test("classifies graceful auto-merge fallback cases", () => {
    expect(classifyAutoMergeFailure("GraphQL: Pull request is in clean status")).toBe("clean-status");
    expect(classifyAutoMergeFailure("Auto-merge is disabled for this repository")).toBe("unsupported");
    expect(classifyAutoMergeFailure("network failed")).toBe("other");
  });

  test("extracts the existing PR url from a duplicate create failure", () => {
    expect(
      parseExistingPullRequestUrl(
        'a pull request for branch "fix/x" into branch "main" already exists:\nhttps://github.com/acme/repo/pull/42',
      ),
    ).toBe("https://github.com/acme/repo/pull/42");
    expect(parseExistingPullRequestUrl("network failed")).toBeNull();
  });

  test("detects a reused branch whose terminal PR is behind local HEAD", () => {
    expect(isTerminalPullRequestSuperseded({ ok: true, code: 0 })).toBe(false);
    expect(isTerminalPullRequestSuperseded({ ok: false, code: 1 })).toBe(true);
    // Unknown object / not a repository: inconclusive, keep the PR.
    expect(isTerminalPullRequestSuperseded({ ok: false, code: 128 })).toBe(false);
  });

  test("recognizes an already current PR branch", () => {
    expect(isPullRequestBranchAlreadyCurrent("PR branch already up-to-date")).toBe(true);
    expect(isPullRequestBranchAlreadyCurrent("already up to date")).toBe(true);
    expect(isPullRequestBranchAlreadyCurrent("merge conflict")).toBe(false);
  });
});

describe("mergeScmPr", () => {
  const cwd = "/tmp/stave-merge-pr";

  test("treats a merged PR as success when gh fails during local cleanup", async () => {
    invalidateGhAuthCache();
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok("authenticated");
      if (command === "gh" && args[0] === "api") return ok(REPO_SETTINGS);
      if (command === "gh" && args[0] === "pr" && args[1] === "merge") {
        return fail("✓ Merged pull request #7\nfatal: 'main' is already checked out at '/repo'");
      }
      if (command === "gh" && args[0] === "pr" && args[1] === "view") {
        return ok(JSON.stringify({ state: "MERGED", mergedAt: "2026-01-01T00:00:00Z", headRefName: "fix/x" }));
      }
      if (command === "git" && args[0] === "push") return ok();
      return undefined;
    });

    const result = await mergeScmPr({ method: "squash", cwd, expectedHeadOid: "abc123", runCommand: run });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.merged).toBe(true);
    expect(result.remoteBranchDeleted).toBe(true);
    expect(result.warning).toContain("gh exited with an error");
    expect(calls).toContain("gh pr merge --squash --match-head-commit abc123");
    expect(calls).toContain("git push origin --delete fix/x");
  });

  test("reports a real merge failure when GitHub still shows the PR open", async () => {
    invalidateGhAuthCache();
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok("authenticated");
      if (command === "gh" && args[0] === "api") return ok(REPO_SETTINGS);
      if (command === "gh" && args[1] === "merge") return fail("GraphQL: Pull request is not mergeable");
      if (command === "gh" && args[1] === "view") {
        return ok(JSON.stringify({ state: "OPEN", mergedAt: null, headRefName: "fix/x" }));
      }
      return undefined;
    });

    const result = await mergeScmPr({ method: "default", cwd, runCommand: run });
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("not mergeable");
    expect(calls.some((line) => line.startsWith("git push"))).toBe(false);
  });

  test("remaps a disallowed merge method and says so", async () => {
    invalidateGhAuthCache();
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok("authenticated");
      if (command === "gh" && args[0] === "api") return ok(REPO_SETTINGS);
      if (command === "gh" && args[1] === "merge") return ok("✓ Merged");
      if (command === "gh" && args[1] === "view") {
        return ok(JSON.stringify({ state: "MERGED", mergedAt: "2026-01-01T00:00:00Z", headRefName: "fix/x" }));
      }
      if (command === "git" && args[0] === "push") return fail("error: unable to delete 'fix/x': remote ref does not exist");
      return undefined;
    });

    const result = await mergeScmPr({ method: "merge", cwd: "/tmp/stave-merge-pr-remap", runCommand: run });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.mergeMethod).toBe("squash");
    expect(result.warning).toContain("does not allow merge merges");
    expect(result.remoteBranchDeleted).toBe(true);
    expect(calls).toContain("gh pr merge --squash");
  });
});

describe("updateScmPrBranch", () => {
  const cwd = "/tmp/stave-update-pr-branch";

  test("updates the branch on GitHub and fast-forwards a clean worktree", async () => {
    invalidateGhAuthCache();
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok("authenticated");
      if (command === "gh" && args[1] === "view") return ok(JSON.stringify({ headRefName: "fix/x", baseRefName: "main" }));
      if (command === "gh" && args[1] === "update-branch") return ok("✓ PR branch fix/x updated");
      if (command === "git" && args[0] === "status") return ok("");
      if (command === "git" && args[0] === "fetch") return ok();
      if (command === "git" && args[0] === "merge") return ok("Fast-forward");
      return undefined;
    });

    const result = await updateScmPrBranch({ cwd, runCommand: run });
    expect(result).toMatchObject({ ok: true, remoteUpdated: true, localSynced: true });
    expect(calls).toContain("gh pr update-branch");
    expect(calls).toContain("git merge --ff-only -- refs/remotes/origin/fix/x");
    // Regression: the old flow rebased locally and never pushed, so GitHub
    // kept reporting BEHIND.
    expect(calls.some((line) => line.startsWith("git rebase"))).toBe(false);
  });

  test("keeps a dirty worktree untouched and warns", async () => {
    invalidateGhAuthCache();
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok("authenticated");
      if (command === "gh" && args[1] === "view") return ok(JSON.stringify({ headRefName: "fix/x", baseRefName: "main" }));
      if (command === "gh" && args[1] === "update-branch") return ok("✓ PR branch fix/x updated");
      if (command === "git" && args[0] === "status") return ok(" M src/app.ts");
      return undefined;
    });

    const result = await updateScmPrBranch({ cwd, runCommand: run });
    expect(result.ok).toBe(true);
    expect(result.localSynced).toBe(false);
    expect(result.warning).toContain("Commit or stash");
    expect(calls.some((line) => line.startsWith("git merge"))).toBe(false);
  });

  test("treats an already current branch as success", async () => {
    invalidateGhAuthCache();
    const { run } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok("authenticated");
      if (command === "gh" && args[1] === "view") return ok(JSON.stringify({ headRefName: "fix/x", baseRefName: "main" }));
      if (command === "gh" && args[1] === "update-branch") return fail("PR branch already up-to-date");
      if (command === "git" && args[0] === "status") return ok("");
      if (command === "git" && args[0] === "fetch") return ok();
      if (command === "git" && args[0] === "merge") return ok("Already up to date.");
      return undefined;
    });

    const result = await updateScmPrBranch({ cwd, runCommand: run });
    expect(result).toMatchObject({ ok: true, remoteUpdated: false, localSynced: true });
  });
});

describe("fetchGitHubPrStatus", () => {
  const cwd = "/tmp/stave-fetch-pr-status";
  const merged = {
    number: 3,
    title: "fix: old",
    state: "MERGED",
    isDraft: false,
    url: "https://github.com/acme/repo/pull/3",
    reviewDecision: "APPROVED",
    mergeable: "UNKNOWN",
    mergeStateStatus: "UNKNOWN",
    statusCheckRollup: [],
    mergedAt: "2026-01-01T00:00:00Z",
    baseRefName: "main",
    headRefName: "fix/x",
    headRefOid: "oldhead",
  };

  test("prefers the open PR for the branch", async () => {
    invalidateGhAuthCache();
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok("authenticated");
      if (command === "git" && args[0] === "rev-parse") return ok("fix/x\n");
      if (command === "gh" && args[1] === "list") {
        return ok(JSON.stringify([{ ...merged, number: 4, state: "OPEN", mergedAt: null, mergeStateStatus: "CLEAN" }]));
      }
      return undefined;
    });

    const result = await fetchGitHubPrStatus({ cwd, runCommand: run });
    expect(result.ok).toBe(true);
    expect(result.pr?.number).toBe(4);
    expect(result.pr?.mergeStateStatus).toBe("CLEAN");
    expect(calls.some((line) => line.startsWith("gh pr view"))).toBe(false);
  });

  test("uses the exact linked PR for a workspace with a different local branch name", async () => {
    invalidateGhAuthCache();
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok("authenticated");
      if (command === "git" && args[0] === "rev-parse") return ok("review-copy");
      if (command === "git" && args[0] === "config") return ok(merged.url);
      if (command === "gh" && args[1] === "view" && args[2] === merged.url) return ok(JSON.stringify(merged));
      return undefined;
    });

    expect((await fetchGitHubPrStatus({ cwd, runCommand: run })).pr?.number).toBe(merged.number);
    expect(calls.some((line) => line.startsWith("gh pr list"))).toBe(false);
  });

  const trackedHead = "a".repeat(40);
  const unrelatedHead = "b".repeat(40);
  const tracked = { ...merged, headRefOid: trackedHead, isCrossRepository: false };

  test.each([
    { name: "a merged PR after the remote-tracking ref is pruned", rows: [tracked], number: 3 },
    { name: "an open PR before merged history", rows: [tracked, { ...tracked, number: 5, state: "OPEN", mergedAt: null }], number: 5 },
    { name: "merged history after rejecting an unrelated open PR", rows: [tracked, { ...tracked, number: 5, state: "OPEN", headRefOid: unrelatedHead }], number: 3 },
    { name: "older matching history after rejecting a newer merged PR", rows: [{ ...tracked, number: 5, headRefOid: unrelatedHead }, tracked], number: 3 },
    { name: "only a fork's PR with the same head name", rows: [{ ...tracked, isCrossRepository: true }], number: null },
    { name: "a different branch in the same repository", rows: [{ ...tracked, headRefName: "fix/y" }], number: null },
  ])("checks the tracked repository for $name", async ({ rows, number }) => {
    invalidateGhAuthCache();
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "git" && args[0] === "rev-parse") return ok("work-copy");
      if (command === "git" && args[0] === "for-each-ref") {
        return ok("refs/heads/work-copy\tupstream/team\trefs/heads/fix/x\trefs/remotes/upstream/team/fix/x");
      }
      if (command === "git" && args[0] === "remote") return ok("git@github.com:acme/repo.git");
      if (command === "git" && args[0] === "merge-base") return args.includes(unrelatedHead) ? fail("", 1) : ok();
      if (command === "gh" && args[0] === "auth") return ok();
      if (command === "gh" && args[1] === "view") return fail("no pull requests found for branch work-copy");
      if (command === "gh" && args[1] === "list") return ok(JSON.stringify(args.includes("--repo") ? rows : []));
    });

    const result = await fetchGitHubPrStatus({ cwd, runCommand: run, includeTrackedBranch: true });
    expect(result.ok).toBe(true);
    expect(result.pr?.number ?? null).toBe(number);
    expect(calls).toContain("git remote get-url -- upstream/team");
    expect(calls.some((line) => line.startsWith("gh pr list --repo github.com/acme/repo --head fix/x --state all"))).toBe(true);
  });

  test("ignores a merged upstream PR and a divergent open upstream PR for reused local work", async () => {
    invalidateGhAuthCache();
    for (const state of ["MERGED", "OPEN"]) {
      const { run } = scriptedRunner((command, args) => {
        if (command === "git" && args[0] === "rev-parse") return ok("work-copy");
        if (command === "git" && args[0] === "for-each-ref") return ok("refs/heads/work-copy\torigin\trefs/heads/fix/x\trefs/remotes/origin/fix/x");
        if (command === "git" && args[0] === "remote") return ok("https://github.com/acme/repo.git");
        if (command === "git" && args[0] === "merge-base") return fail("", 1);
        if (command === "gh" && args[0] === "auth") return ok();
        if (command === "gh" && args[1] === "view") return fail("no pull requests found for branch work-copy");
        if (command === "gh" && args[1] === "list") return ok(JSON.stringify(args.includes("--repo") ? [{ ...tracked, state }] : []));
      });
      expect(await fetchGitHubPrStatus({ cwd, runCommand: run, includeTrackedBranch: true })).toEqual({ ok: true, pr: null, stderr: "" });
    }
  });

  test("drops a merged PR once the reused branch has new local commits", async () => {
    invalidateGhAuthCache();
    const { run } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok("authenticated");
      if (command === "git" && args[0] === "rev-parse") return ok("fix/x\n");
      if (command === "gh" && args[1] === "list") return ok("[]");
      if (command === "gh" && args[1] === "view") return ok(JSON.stringify(merged));
      if (command === "git" && args[0] === "merge-base") return fail("", 1);
      return undefined;
    });

    const result = await fetchGitHubPrStatus({ cwd, runCommand: run });
    expect(result).toEqual({ ok: true, pr: null, stderr: "" });
  });

  test("keeps the merged PR while local HEAD still matches it", async () => {
    invalidateGhAuthCache();
    const { run } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok("authenticated");
      if (command === "git" && args[0] === "rev-parse") return ok("fix/x\n");
      if (command === "gh" && args[1] === "list") return ok("[]");
      if (command === "gh" && args[1] === "view") return ok(JSON.stringify(merged));
      if (command === "git" && args[0] === "merge-base") return ok();
      return undefined;
    });

    const result = await fetchGitHubPrStatus({ cwd, runCommand: run });
    expect(result.pr?.state).toBe("MERGED");
  });

  test.each([
    { name: "matching tip", head: trackedHead, tip: ok(trackedHead), available: true, state: "MERGED" },
    { name: "advanced tip", head: trackedHead, tip: ok(unrelatedHead), available: true, state: undefined },
    { name: "missing PR head", head: null, tip: ok(trackedHead), available: false, state: undefined },
    { name: "unavailable local tip", head: trackedHead, tip: fail("", 1), available: false, state: undefined },
  ])("checks a named branch for cleanup merge evidence ($name)", async ({ head, tip, available, state }) => {
    invalidateGhAuthCache();
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok();
      if (command === "gh" && args[1] === "view" && args[2] === "fix/x") return ok(JSON.stringify({ ...merged, headRefOid: head }));
      if (command === "git" && args[3] === "refs/heads/fix/x^{commit}") return tip;
    });

    const result = await fetchGitHubPrStatus({ cwd, target: "fix/x", requireMatchingBranchTip: true, runCommand: run });
    expect(result.ok).toBe(available);
    expect(result.pr?.state).toBe(state);
    if (head) expect(calls).toContain("git rev-parse --verify --quiet refs/heads/fix/x^{commit}");
  });

  test("reports gh failures instead of pretending there is no PR", async () => {
    invalidateGhAuthCache();
    const { run } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return fail("You are not logged into any GitHub hosts.");
      return undefined;
    });

    const result = await fetchGitHubPrStatus({ cwd: "/tmp/stave-fetch-pr-status-auth", runCommand: run });
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("not authenticated");
  });
});

describe("top bar PR actions with a different local branch name", () => {
  const cwd = "/tmp/stave-alias-pr-actions";
  const prUrl = "https://github.com/acme/repo/pull/42";

  test("targets ready, update and merge at the displayed PR URL", async () => {
    invalidateGhAuthCache();
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok();
      if (command === "gh" && args[0] === "api") return ok(REPO_SETTINGS);
      if (command === "gh" && args[2] === prUrl) {
        if (args[1] === "view") {
          return ok(JSON.stringify({ state: "MERGED", headRefName: "fix/x", isCrossRepository: false }));
        }
        return ok();
      }
      if (command === "git" && args[0] === "rev-parse") return ok("work-copy");
      if (command === "git" && args[0] === "for-each-ref") return ok("refs/heads/work-copy\tupstream\trefs/heads/fix/x\trefs/remotes/upstream/fix/x");
      if (command === "git" && args[0] === "remote") return ok("git@github.com:acme/repo.git");
      if (command === "git" && ["status", "fetch", "merge"].includes(args[0]!)) return ok();
    });
    expect(await setScmPrReady({ cwd, prUrl, runCommand: run })).toMatchObject({ ok: true });
    expect(await updateScmPrBranch({ cwd, prUrl, runCommand: run })).toMatchObject({ ok: true, localSynced: true });
    expect(await mergeScmPr({ cwd, prUrl, expectedHeadOid: "abc123", runCommand: run })).toMatchObject({ ok: true, merged: true });
    expect(calls).toContain(`gh pr ready ${prUrl}`);
    expect(calls).toContain(`gh pr update-branch ${prUrl}`);
    expect(calls).toContain("git merge --ff-only -- refs/remotes/upstream/fix/x");
    expect(calls).toContain("gh api --hostname github.com repos/acme/repo");
    expect(calls).toContain(`gh pr merge ${prUrl} --squash --match-head-commit abc123`);
    expect(calls).toContain(`gh pr view ${prUrl} --json state,mergedAt,headRefName,headRefOid,isCrossRepository`);
    expect(calls.some((line) => line.startsWith("git push"))).toBe(false);
  });

  test("rejects an option in place of a PR URL before running commands", async () => {
    const { run, calls } = scriptedRunner(() => undefined);
    const args = { cwd, prUrl: "--admin", runCommand: run };
    expect(await setScmPrReady(args)).toMatchObject({ ok: false });
    expect(await updateScmPrBranch(args)).toMatchObject({ ok: false });
    expect(await mergeScmPr(args)).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });
});

describe("pull request check counts", () => {
  const checkRun = (name: string, status: string, conclusion: string | null, startedAt = "2026-01-01T00:00:00Z") => ({
    __typename: "CheckRun",
    name,
    status,
    conclusion,
    startedAt,
  });

  test("counts each check once, at its latest run, and names failing and running ones", () => {
    expect(
      summarizePrChecks([
        checkRun("lint", "COMPLETED", "SUCCESS"),
        checkRun("e2e", "COMPLETED", "FAILURE", "2026-01-01T00:00:00Z"),
        // A newer run of e2e replaces the failed one.
        checkRun("e2e", "IN_PROGRESS", null, "2026-01-01T01:00:00Z"),
        checkRun("build", "COMPLETED", "TIMED_OUT"),
        checkRun("docs", "COMPLETED", "SKIPPED"),
        { __typename: "StatusContext", context: "deploy/preview", state: "PENDING" },
        { __typename: "StatusContext", context: "license", state: "SUCCESS" },
      ]),
    ).toEqual({
      total: 6,
      passed: 3,
      failed: 1,
      pending: 2,
      failedNames: ["build"],
      pendingNames: ["e2e", "deploy/preview"],
    });
  });

  test("an expired or failed-to-start check fails and is never counted as passed", () => {
    const summary = summarizePrChecks([
      checkRun("lint", "COMPLETED", "SUCCESS"),
      checkRun("build", "COMPLETED", "STALE"),
      checkRun("deploy", "COMPLETED", "STARTUP_FAILURE"),
      checkRun("docs", "COMPLETED", "NEUTRAL"),
      checkRun("e2e", "WAITING", null),
      checkRun("lighthouse", "COMPLETED", null),
      { __typename: "StatusContext", context: "license", state: "ERROR" },
      { __typename: "StatusContext", context: "preview", state: "EXPECTED" },
    ]);
    expect(summary).toEqual({
      total: 8,
      passed: 2,
      failed: 3,
      pending: 3,
      failedNames: ["build", "deploy", "license"],
      pendingNames: ["e2e", "lighthouse", "preview"],
    });
    // The chip and its tooltip say so, rather than "1/1 checks".
    const stale = summarizePrChecks([checkRun("build", "COMPLETED", "STALE")]);
    expect(formatPrChecksCount(stale)).toBe("0/1 checks");
    expect(describePrChecks(stale)).toEqual(["0 of 1 checks passed", "Failing: build"]);
  });

  test("reports nothing when the pull request has no checks", () => {
    expect(summarizePrChecks([])).toBeUndefined();
    expect(summarizePrChecks(undefined)).toBeUndefined();
  });

  test("the PR status payload carries the counts beside the rollup", async () => {
    invalidateGhAuthCache();
    const { run } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok("authenticated");
      if (command === "git" && args[0] === "rev-parse") return ok("fix/x\n");
      if (command === "gh" && args[1] === "list") {
        return ok(
          JSON.stringify([
            {
              number: 9,
              title: "fix: checks",
              state: "OPEN",
              isDraft: false,
              url: "https://github.com/acme/repo/pull/9",
              reviewDecision: "APPROVED",
              mergeable: "MERGEABLE",
              mergeStateStatus: "UNSTABLE",
              statusCheckRollup: [
                checkRun("lint", "COMPLETED", "SUCCESS"),
                checkRun("e2e", "COMPLETED", "FAILURE"),
              ],
              mergedAt: null,
              baseRefName: "main",
              headRefName: "fix/x",
              headRefOid: "abc",
            },
          ]),
        );
      }
      return undefined;
    });

    const result = await fetchGitHubPrStatus({ cwd: "/tmp/stave-fetch-pr-checks", runCommand: run });
    expect(result.pr?.checksRollup).toBe("FAILURE");
    expect(result.pr?.checks).toEqual({
      total: 2,
      passed: 1,
      failed: 1,
      pending: 0,
      failedNames: ["e2e"],
      pendingNames: [],
    });
  });

  test("a pull request whose only check expired rolls up as failing", async () => {
    invalidateGhAuthCache();
    const { run } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok("authenticated");
      if (command === "git" && args[0] === "rev-parse") return ok("fix/y\n");
      if (command === "gh" && args[1] === "list") {
        return ok(
          JSON.stringify([
            {
              number: 10,
              title: "fix: stale",
              state: "OPEN",
              isDraft: false,
              url: "https://github.com/acme/repo/pull/10",
              reviewDecision: "APPROVED",
              mergeable: "MERGEABLE",
              mergeStateStatus: "BLOCKED",
              statusCheckRollup: [checkRun("build", "COMPLETED", "STALE")],
              mergedAt: null,
              baseRefName: "main",
              headRefName: "fix/y",
              headRefOid: "def",
            },
          ]),
        );
      }
      return undefined;
    });

    const result = await fetchGitHubPrStatus({ cwd: "/tmp/stave-fetch-pr-stale", runCommand: run });
    expect(result.pr?.checksRollup).toBe("FAILURE");
    expect(result.pr?.checks).toMatchObject({ total: 1, passed: 0, failed: 1, failedNames: ["build"] });
  });
});

describe("gh auth cache", () => {
  test("caches successful GitHub authentication by cwd", async () => {
    invalidateGhAuthCache();
    let now = 1_000;
    let calls = 0;
    const runCommand: NonNullable<Parameters<typeof ensureGhAuth>[0]["runCommand"]> = async () => {
      calls += 1;
      return { ok: true, code: 0, stdout: "authenticated", stderr: "" };
    };

    await ensureGhAuth({ cwd: "/tmp/stave-auth-cache", now: () => now, runCommand });
    await ensureGhAuth({ cwd: "/tmp/stave-auth-cache", now: () => now, runCommand });
    expect(calls).toBe(1);

    now += 5 * 60_000 + 1;
    await ensureGhAuth({ cwd: "/tmp/stave-auth-cache", now: () => now, runCommand });
    expect(calls).toBe(2);
  });

  test("retries a cached GitHub authentication failure after the short ttl", async () => {
    invalidateGhAuthCache();
    let now = 1_000;
    let calls = 0;
    const runCommand: NonNullable<Parameters<typeof ensureGhAuth>[0]["runCommand"]> = async () => {
      calls += 1;
      return { ok: false, code: 1, stdout: "", stderr: "not authenticated" };
    };

    await ensureGhAuth({ cwd: "/tmp/stave-auth-failure-cache", now: () => now, runCommand });
    await ensureGhAuth({ cwd: "/tmp/stave-auth-failure-cache", now: () => now, runCommand });
    expect(calls).toBe(1);

    now += 20_001;
    await ensureGhAuth({ cwd: "/tmp/stave-auth-failure-cache", now: () => now, runCommand });
    expect(calls).toBe(2);
  });
});

describe("PR writes pinned to a URL or commit", () => {
  const cwd = "/tmp/stave-pr-pinned";
  const prUrl = "https://github.com/acme/repo/pull/7";
  const branch = "fix/x";
  const headOid = "a".repeat(40);
  const originUrl = "git@github.com:acme/repo.git";
  const defaultRepository = JSON.stringify({ url: "https://github.com/acme/repo", network: 40 });

  test.each(["origin", "fork", "different origin", "other branch", "missing head", "advanced head"] as const)(
    "cleans up only the merged origin branch (%s)",
    async (scenario) => {
      invalidateGhAuthCache();
      const { run, calls } = scriptedRunner((command, args) => {
        if (command === "gh" && args[0] === "auth") return ok();
        if (command === "gh" && args[0] === "api") return ok(REPO_SETTINGS);
        if (command === "gh" && args[1] === "merge") return ok();
        if (command === "gh" && args[1] === "view") {
          return ok(JSON.stringify({
            state: "MERGED", headRefName: branch,
            headRefOid: scenario === "missing head" ? "" : headOid,
            isCrossRepository: scenario === "fork",
          }));
        }
        if (command === "git" && args[0] === "remote") {
          return ok(scenario === "different origin" ? "git@github.com:someone/repo.git" : "git@github.com:acme/repo.git");
        }
        if (command === "git" && args[0] === "rev-parse") return ok(scenario === "other branch" ? "other" : branch);
        if (command === "git" && args[0] === "push") return scenario === "advanced head" ? fail("stale info") : ok();
      });
      const result = await mergeScmPr({ cwd, prUrl, expectedHeadOid: headOid, runCommand: run });
      expect(result).toMatchObject({ ok: true, merged: true, remoteBranchDeleted: scenario === "origin" });
      expect(calls).toContain(`gh pr merge ${prUrl} --squash --match-head-commit ${headOid}`);
      const pushes = calls.filter((call) => call.startsWith("git push "));
      expect(pushes).toEqual(scenario === "origin" || scenario === "advanced head"
        ? [`git push --force-with-lease=refs/heads/${branch}:${headOid} origin --delete ${branch}`]
        : []);
      if (scenario === "advanced head") expect(result).toMatchObject({ warning: expect.stringContaining("stale info") });
    },
  );

  test.each([false, true])("creates and queues the pinned PR only if the remote head matches (matches=%s)", async (matches) => {
    invalidateGhAuthCache();
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok();
      if (command === "gh" && args[0] === "api") return ok(args.includes("--jq") ? defaultRepository : REPO_SETTINGS);
      if (command === "git" && args[0] === "remote") return ok(originUrl);
      if (command === "git" && args[0] === "ls-remote") return ok(`${matches ? headOid : "b".repeat(40)}\trefs/heads/${branch}\n`);
      if (command === "gh" && args[1] === "create") return ok(prUrl);
      if (command === "gh" && args[1] === "merge") return ok();
    });
    const result = await createScmPullRequest({ cwd, title: " A confirmed change", baseBranch: "main",
      source: { branch, headOid }, autoMerge: true, runCommand: run });
    expect(calls).toContain(`git ls-remote --exit-code --refs -- ${originUrl} refs/heads/${branch}`);
    if (matches) {
      expect(result).toMatchObject({ ok: true, prUrl, autoMergeEnabled: true });
      expect(calls).toContain(`gh pr create --title  A confirmed change --body  --base main --repo github.com/acme/repo --head ${branch}`);
      expect(calls).toContain(`gh pr merge ${prUrl} --match-head-commit ${headOid} --auto --squash --delete-branch`);
    } else {
      expect(result).toMatchObject({ ok: false, sourceChanged: true });
      expect(calls.some((call) => call.startsWith("gh pr "))).toBe(false);
    }
  });

  test("uses the configured upstream as base and verifies the fork at its push URL", async () => {
    invalidateGhAuthCache();
    const forkUrl = "git@github.com:contributor/renamed-fork.git";
    const mirrorUrl = "https://github.com/other/repo.git";
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok();
      if (command === "gh" && args.includes("repos/{owner}/{repo}")) return ok(defaultRepository);
      if (command === "gh" && args.includes("repos/other/repo")) {
        return ok(JSON.stringify({ url: "https://github.com/other/repo", network: 41 }));
      }
      if (command === "gh" && args.includes("repos/contributor/renamed-fork")) {
        return ok(JSON.stringify({ url: "https://github.com/contributor/renamed-fork", network: 40 }));
      }
      if (command === "git" && args[0] === "remote") return ok(`${mirrorUrl}\n${forkUrl}\n`);
      if (command === "git" && args[0] === "ls-remote" && args.includes(forkUrl)) {
        return ok(`${headOid}\trefs/heads/${branch}\n`);
      }
      if (command === "gh" && args[1] === "create") return ok(prUrl);
    });
    const result = await createScmPullRequest({ cwd, title: "A confirmed change", baseBranch: "main",
      source: { branch, headOid }, runCommand: run });
    expect(result).toMatchObject({ ok: true, prUrl });
    expect(calls).toContain(`gh pr create --title A confirmed change --body  --base main --repo github.com/acme/repo --head contributor:${branch}`);
    expect(calls.filter((call) => call.startsWith("git ls-remote"))).toEqual([
      `git ls-remote --exit-code --refs -- ${forkUrl} refs/heads/${branch}`,
    ]);
  });

  test("only checks configured push URLs and can use a second URL for the base repository", async () => {
    invalidateGhAuthCache();
    const alternateUrl = "https://github.com/acme/repo.git";
    const { run, calls } = scriptedRunner((command, args) => {
      if (command === "gh" && args[0] === "auth") return ok();
      if (command === "gh" && args.includes("repos/{owner}/{repo}")) return ok(defaultRepository);
      if (command === "git" && args[0] === "remote") return ok(`${originUrl}\n${alternateUrl}\n`);
      if (command === "git" && args[0] === "ls-remote" && args.includes(originUrl)) return fail("ref absent", 2);
      if (command === "git" && args[0] === "ls-remote" && args.includes(alternateUrl)) {
        return ok(`${headOid}\trefs/heads/${branch}\n`);
      }
      if (command === "gh" && args[1] === "create") return ok(prUrl);
    });
    expect(await createScmPullRequest({ cwd, title: "Confirmed", source: { branch, headOid }, runCommand: run }))
      .toMatchObject({ ok: true, prUrl });
    expect(calls.filter((call) => call.startsWith("git ls-remote"))).toEqual(
      [originUrl, alternateUrl].map((url) => `git ls-remote --exit-code --refs -- ${url} refs/heads/${branch}`),
    );
  });
});
