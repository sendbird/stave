import { promises as fs } from "node:fs";
import { isManagedWorkspaceDependencyLink } from "./workspace-linked-shelf";
import {
  attachGraphRefs,
  parseGraphLog,
  parseGraphRefs,
  parseGraphWorkingTreeStatus,
} from "../../src/lib/git-graph/graph-log";
import {
  buildGraphCommitDetails,
  mergeGraphFileChanges,
  parseGraphNameStatus,
  parseGraphNumstat,
} from "../../src/lib/git-graph/commit-details";
import type {
  GraphCommitDetailsResult,
  GraphFileChange,
  GraphResult,
} from "../../src/lib/git-graph/types";
import { parseWorktreePathByBranch } from "../../src/lib/source-control-worktrees";
import {
  bucketOfRollupCheck,
  type CheckBucket,
  type PullRequestCheck,
} from "../../src/lib/agent-runs/checks";
import type {
  ConcretePrMergeMethod,
  GitHubPrChecks,
  GitHubPrPayload,
  PrMergeMethod,
} from "../../src/lib/pr-status";
import type { DetachedCheckoutResult } from "../main/types";
import {
  buildSourceControlDiffPreview,
} from "../../src/lib/source-control-diff";
import {
  hasConflictItems,
  parseStatusLines,
  resolveCommandCwd,
  runCommandArgs,
} from "../main/utils/command";
import { resolveRootFilePath } from "../main/utils/filesystem";
import { ensureGhAuth, invalidateGhAuthCache } from "./gh-auth";
import { parseGitRemoteRepository } from "./git-remote-repository";
import { readScmPrSource } from "./scm-pr-source";
import { GIT_OID_PATTERN, selectedScmCommitPaths, type PrPublishSource, type ScmCommitArgs, type ScmPrSource, type ScmStatusArgs } from "../../src/lib/scm-pr-source";

const GIT_STATUS_PORCELAIN_ALL_UNTRACKED_ARGS = [
  "status",
  "--porcelain",
  "--untracked-files=all",
  // NUL-delimited so paths with spaces or non-ASCII bytes arrive verbatim
  // instead of the quoted/escaped display form.
  "-z",
];

const GITHUB_PR_JSON_FIELDS = [
  "number",
  "title",
  "state",
  "isDraft",
  "url",
  "reviewDecision",
  "mergeable",
  "mergeStateStatus",
  "statusCheckRollup",
  "mergedAt",
  "baseRefName",
  "headRefName",
  // Head commit, so an attached PR-context excerpt can tell when the PR moved
  // under it (`src/lib/pr-context.ts#isPrContextAttachmentStale`).
  "headRefOid",
].join(",");

export function invalidateCachedGhAuthOnFailure(
  result: { ok: boolean; stdout?: string; stderr?: string },
  cwd?: string,
) {
  if (result.ok) {
    return;
  }
  const detail = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
  if (
    /authentication failed|not logged into|gh auth login|not authenticated/i.test(
      detail,
    )
  ) {
    invalidateGhAuthCache({ cwd });
  }
}

function describeGhAuthFailure(result: { stdout?: string; stderr?: string }) {
  const detail = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
  if (/spawn gh ENOENT|command not found|not recognized/i.test(detail)) {
    return "GitHub CLI is not installed. Install `gh` first.";
  }
  return "GitHub CLI is not authenticated. Run `gh auth login` first.";
}

async function readGitHeadFile(args: { cwd?: string; filePath: string }) {
  const result = await runCommandArgs({
    command: "git",
    commandArgs: ["show", `HEAD:${args.filePath}`],
    cwd: args.cwd,
  });
  return result.ok ? result.stdout : "";
}

async function readWorkingTreeFile(args: { cwd?: string; filePath: string }) {
  const cwd = resolveCommandCwd({ cwd: args.cwd });
  const absolutePath = resolveRootFilePath({
    rootPath: cwd,
    filePath: args.filePath,
  });
  if (!absolutePath) {
    return "";
  }

  try {
    return await fs.readFile(absolutePath, "utf8");
  } catch {
    return "";
  }
}

// Unlike a literal directory pathspec, this glob cannot match descendants.
// Escaping the first character forces a pattern match even for plain names.
const exactPathspec = (path: string) =>
  `:(top,glob)${path.replace(/^.|[\\*?[\]]/gsu, "\\$&")}`;

/** Mutation inputs are exact status paths. Display labels are never pathspecs. */
function selectedPaths({ path, oldPath }: { path: string; oldPath?: string }): string[] {
  return oldPath && oldPath !== path ? [oldPath, path] : [path];
}

export async function discardSourceControlPath(args: {
  oldPath?: string;
  cwd?: string;
  path: string;
}) {
  // The index already points at the destination of a staged rename. Its
  // former name could now belong to an unrelated working-tree file.
  const pathspec = exactPathspec(args.path);
  const restored = await runCommandArgs({
    command: "git",
    commandArgs: ["restore", "--", pathspec],
    cwd: args.cwd,
  });
  if (restored.ok) return restored;

  // A failed restore is not proof that a path is untracked. In particular,
  // clean would otherwise report success even when it removed nothing.
  const untracked = await runCommandArgs({
    command: "git",
    commandArgs: ["ls-files", "--others", "--exclude-standard", "-z", "--", pathspec],
    cwd: args.cwd,
  });
  if (!untracked.ok || untracked.stdout !== args.path + "\0") return restored;
  return runCommandArgs({
    command: "git",
    commandArgs: ["clean", "-f", "--", pathspec],
    cwd: args.cwd,
  });
}

export type ScmCommandRunner = typeof runCommandArgs;

/** How many failing or running check names a payload carries. */
const PR_CHECK_NAME_LIMIT = 10;

/** The summary field each shared check bucket is counted in. */
const PR_CHECK_COUNT_KEY = {
  pass: "passed",
  fail: "failed",
  pending: "pending",
} as const satisfies Record<CheckBucket, keyof GitHubPrChecks>;

function prCheckName(check: Record<string, unknown>) {
  const name = check.__typename === "StatusContext" ? check.context : check.name;
  return typeof name === "string" ? name.trim() : "";
}

/**
 * The latest run of each named check plus every status context, so a
 * re-run check counts once, at its newest result.
 */
function dedupePrChecks(checks: Array<Record<string, unknown>>) {
  const latestCheckRunByName = new Map<string, Record<string, unknown>>();
  const nonCheckRuns: Array<Record<string, unknown>> = [];
  for (const check of checks) {
    if (
      check.__typename === "CheckRun" &&
      typeof check.name === "string" &&
      check.name
    ) {
      const existing = latestCheckRunByName.get(check.name);
      if (!existing) {
        latestCheckRunByName.set(check.name, check);
      } else {
        const existingTime =
          typeof existing.startedAt === "string"
            ? new Date(existing.startedAt).getTime()
            : 0;
        const currentTime =
          typeof check.startedAt === "string"
            ? new Date(check.startedAt).getTime()
            : 0;
        if (currentTime > existingTime) {
          latestCheckRunByName.set(check.name, check);
        }
      }
    } else {
      nonCheckRuns.push(check);
    }
  }
  return [...latestCheckRunByName.values(), ...nonCheckRuns];
}

/**
 * Per-check counts and the names of checks that fail or still run. Each check
 * is bucketed by `bucketOfRollupCheck`, the rules the checks watch uses, so
 * the chip's count and `checksRollup` (derived from these counts) agree with
 * it: an expired (stale) or failed-to-start check fails, a neutral or skipped
 * one passes, and one that has not finished is still running.
 */
export function summarizePrChecks(
  rawChecks: unknown,
): GitHubPrChecks | undefined {
  const checks = Array.isArray(rawChecks)
    ? rawChecks.filter(
        (check): check is Record<string, unknown> =>
          Boolean(check) && typeof check === "object",
      )
    : [];
  if (checks.length === 0) {
    return undefined;
  }
  const summary: GitHubPrChecks = {
    total: 0,
    passed: 0,
    failed: 0,
    pending: 0,
    failedNames: [],
    pendingNames: [],
  };
  for (const check of dedupePrChecks(checks)) {
    const bucket = bucketOfRollupCheck(check);
    summary.total += 1;
    summary[PR_CHECK_COUNT_KEY[bucket]] += 1;
    const names =
      bucket === "fail"
        ? summary.failedNames
        : bucket === "pending"
          ? summary.pendingNames
          : null;
    const name = prCheckName(check);
    if (names && name && names.length < PR_CHECK_NAME_LIMIT) {
      names.push(name);
    }
  }
  return summary;
}

function parseGitHubPrPayload(raw: Record<string, unknown>): GitHubPrPayload {
  const checks = summarizePrChecks(raw.statusCheckRollup);
  const checksRollup: GitHubPrPayload["checksRollup"] = !checks
    ? null
    : checks.failed > 0
      ? "FAILURE"
      : checks.pending > 0
        ? "PENDING"
        : "SUCCESS";

  const payload: GitHubPrPayload = {
    number: typeof raw.number === "number" ? raw.number : 0,
    title: typeof raw.title === "string" ? raw.title : "",
    state: (raw.state as GitHubPrPayload["state"] | undefined) ?? "OPEN",
    isDraft: Boolean(raw.isDraft),
    url: typeof raw.url === "string" ? raw.url : "",
    reviewDecision:
      (raw.reviewDecision as GitHubPrPayload["reviewDecision"] | undefined) ??
      null,
    mergeable:
      (raw.mergeable as GitHubPrPayload["mergeable"] | undefined) ?? "UNKNOWN",
    mergeStateStatus:
      (raw.mergeStateStatus as GitHubPrPayload["mergeStateStatus"] | undefined) ??
      "UNKNOWN",
    checksRollup,
    ...(checks ? { checks } : {}),
    mergedAt: typeof raw.mergedAt === "string" ? raw.mergedAt : null,
    baseRefName: typeof raw.baseRefName === "string" ? raw.baseRefName : "",
    headRefName: typeof raw.headRefName === "string" ? raw.headRefName : "",
    headRefOid:
      typeof raw.headRefOid === "string" && raw.headRefOid
        ? raw.headRefOid
        : null,
  };
  return payload;
}

async function resolveCurrentScmBranch(args: {
  cwd?: string;
  runCommand?: ScmCommandRunner;
}) {
  const result = await (args.runCommand ?? runCommandArgs)({
    command: "git",
    commandArgs: ["rev-parse", "--abbrev-ref", "HEAD"],
    cwd: args.cwd,
  });
  const branch = result.ok ? result.stdout.trim() : "";
  return branch && branch !== "HEAD" ? branch : null;
}

/**
 * `gh pr view` without a number resolves the most recent PR for the branch
 * across every state, so a branch name reused after a merge keeps reporting
 * the old merged PR. When local HEAD has commits the terminal PR never saw,
 * the branch has moved on and the PR no longer describes this workspace.
 */
export function isTerminalPullRequestSuperseded(ancestorCheck: {
  ok: boolean;
  code: number;
}) {
  if (ancestorCheck.ok) {
    return false;
  }
  // Exit 1 = HEAD is not an ancestor of the PR head. Any other exit (unknown
  // object, not a repository) is inconclusive, so keep the PR.
  return ancestorCheck.code === 1;
}

async function readBranchUpstream(args: { branch: string; cwd?: string; run: ScmCommandRunner }) {
  const { branch, cwd, run } = args;
  // The config-backed fields still resolve after the remote-tracking ref is pruned.
  const tracking = await run({
    command: "git",
    commandArgs: [
      "for-each-ref",
      "--format=%(refname)%09%(upstream:remotename)%09%(upstream:remoteref)%09%(upstream)",
      `refs/heads/${branch}`,
    ],
    cwd,
  });
  if (!tracking.ok) return null;
  const row = tracking.stdout.split("\n").find((line) => line.startsWith(`refs/heads/${branch}\t`));
  const [, remote, ref, trackingRef] = row?.split("\t") ?? [];
  if (!remote || remote === "." || !ref?.startsWith("refs/heads/")) return null;
  return { remote, head: ref.slice("refs/heads/".length), trackingRef };
}

async function readRemoteRepository(args: { remote: string; cwd?: string; run: ScmCommandRunner }) {
  const result = await args.run({
    command: "git",
    commandArgs: ["remote", "get-url", "--", args.remote],
    cwd: args.cwd,
  });
  const repository = result.ok ? parseGitRemoteRepository(result.stdout) : null;
  return repository ? `${repository.host}/${repository.owner}/${repository.name}` : null;
}

async function readTrackedBranchPr(args: { branch: string; cwd?: string; run: ScmCommandRunner }) {
  const { branch, cwd, run } = args;
  const upstream = await readBranchUpstream(args);
  if (!upstream || upstream.head === branch) return null;
  const { remote, head } = upstream;
  const repository = await readRemoteRepository({ remote, cwd, run });
  if (!repository) return null;
  const result = await run({
    command: "gh",
    commandArgs: [
      "pr", "list", "--repo", repository, "--head", head,
      "--state", "all", "--json", `${GITHUB_PR_JSON_FIELDS},isCrossRepository`,
    ],
    cwd,
  });
  invalidateCachedGhAuthOnFailure(result, cwd);
  if (!result.ok) return { ok: false, pr: null, stderr: result.stderr };

  let candidates: GitHubPrPayload[];
  try {
    const rows = JSON.parse(result.stdout) as Record<string, unknown>[];
    candidates = rows
      .filter((item) => item.headRefName === head && item.isCrossRepository === false)
      .map(parseGitHubPrPayload)
      .sort((a, b) => Number(b.state === "OPEN") - Number(a.state === "OPEN"));
  } catch {
    return { ok: false, pr: null, stderr: "Failed to parse PR status JSON." };
  }

  for (const pr of candidates) {
    if (!pr.headRefOid || !/^[0-9a-f]{40,64}$/i.test(pr.headRefOid)) continue;
    // A reused head branch can have unrelated PRs. Keep looking after a mismatch.
    const covered = await run({ command: "git", commandArgs: ["merge-base", "--is-ancestor", "HEAD", pr.headRefOid], cwd });
    if (covered.ok) return { ok: true, pr, stderr: "" };
    if (pr.state === "OPEN" && covered.code === 1) {
      // An open PR can be behind local commits that have yet to be pushed.
      const ahead = await run({ command: "git", commandArgs: ["merge-base", "--is-ancestor", pr.headRefOid, "HEAD"], cwd });
      if (ahead.ok) return { ok: true, pr, stderr: "" };
    }
  }
  return null;
}

export async function fetchGitHubPrStatus(args: {
  cwd?: string;
  target?: string;
  /**
   * `[HOST/]OWNER/REPO` for `gh --repo`: read `target` in that repository
   * instead of the checkout's. Needs `target`; a repository gh cannot resolve
   * is a failed read, not "no pull request".
   */
  repository?: string;
  /** Workspace UI can discover PRs published under a differently named upstream. */
  includeTrackedBranch?: boolean;
  /** For cleanup, `target` names a local branch and a merged PR must match its tip. */
  requireMatchingBranchTip?: boolean;
  runCommand?: ScmCommandRunner;
}) {
  if (args.requireMatchingBranchTip && !args.target) {
    return { ok: false, pr: null, stderr: "A cleanup pull request lookup needs a local branch name." };
  }
  if (args.repository && !args.target) {
    // The branch lookup below only knows the checkout's repository.
    return { ok: false, pr: null, stderr: "A pull request in another repository needs its number." };
  }
  const run = args.runCommand ?? runCommandArgs;
  const authResult = await ensureGhAuth({
    cwd: args.cwd,
    runCommand: args.runCommand,
  });
  if (!authResult.ok) {
    return {
      ok: false,
      pr: null,
      stderr: describeGhAuthFailure(authResult),
    };
  }

  let branch: string | null = null;
  if (!args.target) {
    // Prefer the open PR for this branch; the state-agnostic `gh pr view`
    // lookup below is only a fallback for merged/closed history.
    branch = await resolveCurrentScmBranch({
      cwd: args.cwd,
      runCommand: args.runCommand,
    });
    if (branch) {
      const linkedPr = await run({
        command: "git",
        commandArgs: ["config", "--get", `branch.${branch}.stave-pr-url`],
        cwd: args.cwd,
      });
      if (linkedPr.ok && /^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(linkedPr.stdout.trim())) {
        return fetchGitHubPrStatus({ ...args, target: linkedPr.stdout.trim() });
      }
      const listResult = await run({
        command: "gh",
        commandArgs: [
          "pr",
          "list",
          "--head",
          branch,
          "--state",
          "open",
          "--limit",
          "1",
          "--json",
          GITHUB_PR_JSON_FIELDS,
        ],
        cwd: args.cwd,
      });
      invalidateCachedGhAuthOnFailure(listResult, args.cwd);
      if (listResult.ok) {
        try {
          const items = JSON.parse(listResult.stdout);
          const first = Array.isArray(items) ? items[0] : null;
          if (first && typeof first === "object") {
            return {
              ok: true,
              pr: parseGitHubPrPayload(first as Record<string, unknown>),
              stderr: "",
            };
          }
        } catch {
          // Fall through to `gh pr view`.
        }
      }
    }
  }

  const commandArgs = ["pr", "view"];
  if (args.target) {
    commandArgs.push(args.target);
  }
  if (args.repository) {
    commandArgs.push("--repo", args.repository);
  }
  commandArgs.push("--json", GITHUB_PR_JSON_FIELDS);

  const result = await run({
    command: "gh",
    commandArgs,
    cwd: args.cwd,
  });
  invalidateCachedGhAuthOnFailure(result, args.cwd);

  if (!result.ok) {
    const missingRepository =
      Boolean(args.repository) && result.stderr.includes("Could not resolve to a Repository");
    const noPr =
      !missingRepository &&
      (result.stderr.includes("no pull requests found") ||
        result.stderr.includes("Could not resolve") ||
        result.stderr.includes("no open pull requests"));
    if (noPr) {
      if (branch && args.includeTrackedBranch) {
        const tracked = await readTrackedBranchPr({ branch, cwd: args.cwd, run });
        if (tracked) return tracked;
      }
      return { ok: true, pr: null, stderr: "" };
    }
    return { ok: false, pr: null, stderr: result.stderr };
  }

  let pr: ReturnType<typeof parseGitHubPrPayload>;
  try {
    pr = parseGitHubPrPayload(JSON.parse(result.stdout));
  } catch {
    return { ok: false, pr: null, stderr: "Failed to parse PR status JSON." };
  }

  if (args.requireMatchingBranchTip && args.target && pr.state === "MERGED") {
    if (pr.headRefName !== args.target) return { ok: true, pr: null, stderr: "" };
    const head = pr.headRefOid;
    if (!head || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(head)) {
      return { ok: false, pr: null, stderr: "The merged pull request head is unavailable." };
    }
    const tip = await run({
      command: "git",
      commandArgs: ["rev-parse", "--verify", "--quiet", `refs/heads/${args.target}^{commit}`],
      cwd: args.cwd,
    });
    if (!tip.ok) return { ok: false, pr: null, stderr: "The local branch tip is unavailable." };
    if (tip.stdout.trim().toLowerCase() !== head.toLowerCase()) return { ok: true, pr: null, stderr: "" };
  }

  if (!args.target && pr.state !== "OPEN" && pr.headRefOid) {
    const ancestorCheck = await run({
      command: "git",
      commandArgs: ["merge-base", "--is-ancestor", "HEAD", pr.headRefOid],
      cwd: args.cwd,
    });
    if (isTerminalPullRequestSuperseded(ancestorCheck)) {
      const tracked = branch && args.includeTrackedBranch
        ? await readTrackedBranchPr({ branch, cwd: args.cwd, run })
        : null;
      return tracked ?? { ok: true, pr: null, stderr: "" };
    }
  }

  return { ok: true, pr, stderr: "" };
}

/**
 * The raw check rows of a pull request, for an agent run's Watch checks action.
 * `gh pr checks` exits non-zero while checks fail or are pending, so the rows
 * are read from stdout whenever it parses; a branch with no checks at all is
 * an empty list, not a failure.
 */
export async function readPullRequestChecks(args: {
  cwd?: string;
  target?: string;
  /** `[HOST/]OWNER/REPO` for `gh --repo`: `target` in that repository instead of the checkout's. */
  repository?: string;
  runCommand?: ScmCommandRunner;
}): Promise<
  | { ok: true; checks: PullRequestCheck[] }
  | { ok: false; stderr: string }
> {
  const run = args.runCommand ?? runCommandArgs;
  const authResult = await ensureGhAuth({ cwd: args.cwd, runCommand: args.runCommand });
  if (!authResult.ok) {
    return { ok: false, stderr: describeGhAuthFailure(authResult) };
  }
  const result = await run({
    command: "gh",
    commandArgs: [
      "pr",
      "checks",
      ...(args.target ? [args.target] : []),
      ...(args.repository ? ["--repo", args.repository] : []),
      "--json",
      "name,state,link,startedAt",
    ],
    cwd: args.cwd,
  });
  invalidateCachedGhAuthOnFailure(result, args.cwd);
  const stdout = result.stdout.trim();
  if (stdout.startsWith("[")) {
    try {
      const rows = JSON.parse(stdout) as unknown[];
      return {
        ok: true,
        checks: rows.flatMap((row): PullRequestCheck[] => {
          if (!row || typeof row !== "object") return [];
          const value = row as Record<string, unknown>;
          if (typeof value.name !== "string" || typeof value.state !== "string") return [];
          return [
            {
              name: value.name,
              state: value.state,
              ...(typeof value.link === "string" && value.link ? { link: value.link } : {}),
              ...(typeof value.startedAt === "string" && value.startedAt
                ? { startedAt: value.startedAt }
                : {}),
            },
          ];
        }),
      };
    } catch {
      // Fall through to the stderr classification below.
    }
  }
  if (/no checks reported/i.test(`${result.stderr}\n${result.stdout}`)) {
    return { ok: true, checks: [] };
  }
  return {
    ok: false,
    stderr: result.stderr.trim() || "Failed to read the pull request's checks.",
  };
}

export async function getScmStatus(args: ScmStatusArgs) {
  const statusResult = await runCommandArgs({
    command: "git",
    commandArgs: GIT_STATUS_PORCELAIN_ALL_UNTRACKED_ARGS,
    cwd: args.cwd,
  });
  const branchResult = await runCommandArgs({
    command: "git",
    commandArgs: ["rev-parse", "--abbrev-ref", "HEAD"],
    cwd: args.cwd,
  });
  const items = statusResult.ok
    ? parseStatusLines({ stdout: statusResult.stdout })
    : [];
  let source: ScmPrSource | undefined;
  if (args.sourcePaths && statusResult.ok && !statusResult.stdoutTruncated) {
    const paths = new Set(selectedScmCommitPaths(items));
    if (args.sourcePaths.every((path) => paths.has(path))) {
      source = await readScmPrSource({ cwd: args.cwd, paths: args.sourcePaths }).catch(() => undefined);
    }
  }
  return {
    ok: statusResult.ok && branchResult.ok,
    branch: branchResult.ok ? branchResult.stdout.trim() : "unknown",
    items,
    ...(source ? { source } : {}),
    hasConflicts: hasConflictItems({ items }),
    stderr: [statusResult.stderr, branchResult.stderr]
      .filter(Boolean)
      .join("\n")
      .trim(),
  };
}

export function stageAllSourceControl(args: { cwd?: string }) {
  return runCommandArgs({
    command: "git",
    commandArgs: ["add", "-A"],
    cwd: args.cwd,
  });
}

/**
 * Fix lintable working-tree files before a commit retry. The scoped commit
 * reads the resulting files directly. An index-based retry restages its fixes.
 */
export async function tryAutoFixLintErrors(args: {
  cwd?: string;
  paths?: string[];
}) {
  let files = [...new Set(args.paths)];
  if (!args.paths) {
    const stagedResult = await runCommandArgs({
      command: "git",
      commandArgs: ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"],
      cwd: args.cwd,
    });
    if (!stagedResult.ok || !stagedResult.stdout.trim()) {
      return {
        ok: false,
        fixAttempted: false,
        stderr: "No staged files to fix.",
      };
    }
    files = stagedResult.stdout.split("\0").filter(Boolean);
  }

  const candidates = files.filter((f) =>
    /\.(js|jsx|ts|tsx|mjs|cjs|vue|svelte)$/.test(f),
  );
  const cwd = resolveCommandCwd({ cwd: args.cwd });
  const lintableFiles = (await Promise.all(candidates.map(async (file) => {
    const absolutePath = resolveRootFilePath({ rootPath: cwd, filePath: `./${file}` });
    const stat = absolutePath && await fs.lstat(absolutePath).catch(() => null);
    return stat && stat.isFile() ? absolutePath : null;
  }))).filter((file): file is string => file !== null);
  if (lintableFiles.length === 0) {
    return {
      ok: false,
      fixAttempted: false,
      stderr: "No lintable staged files.",
    };
  }

  // Try eslint --fix (best-effort; ignore exit code since unfixable errors remain)
  const eslintResult = await runCommandArgs({
    command: "bunx",
    commandArgs: ["--bun", "eslint", "--fix", ...lintableFiles],
    cwd: args.cwd,
  });

  // Try prettier --write (best-effort)
  const prettierResult = await runCommandArgs({
    command: "bunx",
    commandArgs: ["--bun", "prettier", "--write", ...lintableFiles],
    cwd: args.cwd,
  });

  if (!args.paths) {
    await runCommandArgs({
      command: "git",
      commandArgs: ["--literal-pathspecs", "add", "--", ...lintableFiles],
      cwd: args.cwd,
    });
  }

  return {
    ok: true,
    fixAttempted: true,
    eslintOk: eslintResult.ok,
    prettierOk: prettierResult.ok,
    stderr: [eslintResult.stderr, prettierResult.stderr]
      .filter(Boolean)
      .join("\n")
      .trim(),
  };
}

export function unstageAllSourceControl(args: { cwd?: string }) {
  return runCommandArgs({
    command: "git",
    commandArgs: ["--literal-pathspecs", "restore", "--staged", "."],
    cwd: args.cwd,
  });
}

export async function commitSourceControl(args: ScmCommitArgs) {
  const message = args.message.trim();
  if (!message) {
    return {
      ok: false,
      code: -1,
      stdout: "",
      stderr: "Commit message is required.",
    };
  }
  if (args.paths === undefined) {
    return runCommandArgs({
      command: "git",
      commandArgs: ["commit", "-m", message],
      cwd: args.cwd,
    });
  }
  const selectedPaths = new Set(args.paths);
  const status = await runCommandArgs({
    command: "git",
    commandArgs: GIT_STATUS_PORCELAIN_ALL_UNTRACKED_ARGS,
    cwd: args.cwd,
  });
  if (!status.ok) return status;
  const items = parseStatusLines({ stdout: status.stdout });
  const changedPaths = new Set(selectedScmCommitPaths(items));
  if (
    status.stdoutTruncated ||
    selectedPaths.size === 0 ||
    [...selectedPaths].some((path) => !changedPaths.has(path) || path.endsWith("/"))
  ) {
    return {
      ok: false,
      code: -1,
      stdout: "",
      stderr: "",
      ...(args.expectedSource ? { sourceChanged: true } : {}),
    };
  }

  const readSource = () => readScmPrSource({ cwd: args.cwd, paths: [...selectedPaths] }).catch(() => undefined);
  if (args.expectedSource) {
    const source = await readSource();
    if (source?.headOid !== args.expectedSource.headOid || source.filesDigest !== args.expectedSource.filesDigest) {
      return { ok: false, code: -1, stdout: "", stderr: "", sourceChanged: true };
    }
  }

  const untracked = items.filter((item) => item.code === "??" && selectedPaths.has(item.path));
  if (untracked.length > 0) {
    // Path-limited commits need new files in the index. Intent-to-add leaves
    // their contents unstaged if a hook rejects the commit.
    const added = await runCommandArgs({
      command: "git",
      commandArgs: ["add", "--intent-to-add", "--", ...untracked.map((item) => exactPathspec(item.path))],
      cwd: args.cwd,
    });
    if (!added.ok) return added;
  }
  const result = await runCommandArgs({
    command: "git",
    commandArgs: ["commit", "--only", "-m", message, "--", ...Array.from(selectedPaths, exactPathspec)],
    cwd: args.cwd,
  });
  if (!result.ok || !args.expectedSource) return result;
  const source = await readSource();
  // Read the parent of the captured commit, even if another writer has since moved HEAD.
  const parent = source && await runCommandArgs({
    command: "git", commandArgs: ["rev-parse", "--verify", `${source.headOid}^`], cwd: args.cwd,
  });
  if (!source || !parent?.ok || parent.stdout.trim() !== args.expectedSource.headOid ||
      source.filesDigest !== args.expectedSource.filesDigest) {
    return { ...result, sourceChanged: true };
  }
  const [changed, worktree] = await Promise.all([
    runCommandArgs({
      command: "git", commandArgs: ["diff-tree", "--no-commit-id", "--name-only", "--no-renames", "-r", "-z", args.expectedSource.headOid, source.headOid], cwd: args.cwd,
    }),
    runCommandArgs({
      command: "git", commandArgs: ["diff", "--quiet", "--ignore-submodules=dirty", source.headOid, "--", ...Array.from(selectedPaths, exactPathspec)], cwd: args.cwd,
    }),
  ]);
  if (!changed.ok || changed.stdoutTruncated || !worktree.ok ||
      changed.stdout.split("\0").some((path) => path && !selectedPaths.has(path))) {
    return { ...result, sourceChanged: true };
  }
  return { ...result, commitOid: source.headOid };
}

export function stageSourceControlFile(args: { path: string; oldPath?: string; cwd?: string }) {
  return stageSourceControlFiles({ cwd: args.cwd, paths: [args.path] });
}

export function stageSourceControlFiles(args: {
  paths: string[];
  cwd?: string;
}) {
  const pathspecs = args.paths;
  if (pathspecs.length === 0) {
    return Promise.resolve({
      ok: false,
      code: -1,
      stdout: "",
      stderr: "At least one file path is required.",
    });
  }
  return runCommandArgs({
    command: "git",
    commandArgs: ["add", "--", ...Array.from(new Set(pathspecs), exactPathspec)],
    cwd: args.cwd,
  });
}

export function unstageSourceControlFile(args: { path: string; oldPath?: string; cwd?: string }) {
  const paths = selectedPaths(args);
  return runCommandArgs({
    command: "git",
    commandArgs: ["restore", "--staged", "--", ...paths.map(exactPathspec)],
    cwd: args.cwd,
  });
}

export async function diffSourceControlFile(args: {
  path: string;
  oldPath?: string;
  cwd?: string;
}) {
  const paths = selectedPaths(args);
  const [staged, unstaged, oldContent, newContent] = await Promise.all([
    runCommandArgs({
      command: "git",
      commandArgs: ["--literal-pathspecs", "diff", "--cached", "--", ...paths],
      cwd: args.cwd,
    }),
    runCommandArgs({
      command: "git",
      commandArgs: ["--literal-pathspecs", "diff", "--", ...paths],
      cwd: args.cwd,
    }),
    readGitHeadFile({ cwd: args.cwd, filePath: args.oldPath ?? args.path }),
    readWorkingTreeFile({ cwd: args.cwd, filePath: args.path }),
  ]);
  const content = buildSourceControlDiffPreview({
    stagedPatch: staged.stdout,
    unstagedPatch: unstaged.stdout,
  });

  return {
    ok: unstaged.ok || staged.ok,
    content,
    oldContent,
    newContent,
    stderr: [staged.stderr, unstaged.stderr].filter(Boolean).join("\n").trim(),
  };
}

const GRAPH_LOG_FORMAT = "%H%x00%P%x00%an%x00%ae%x00%aI%x00%cI%x00%s%x00";
const GRAPH_REF_FORMAT =
  "%(objectname)%00%(*objectname)%00%(refname)%00%(objecttype)%00";
// Git pretty-format placeholders, each terminated explicitly so free-form text
// cannot be mistaken for the boundary between metadata fields.
const GRAPH_COMMIT_METADATA_FIELDS = [
  "%H",
  "%P",
  "%s",
  "%b",
  "%an",
  "%ae",
  "%aI",
  "%cn",
  "%ce",
  "%cI",
  "%G?",
  "%GK",
  "%GS",
] as const;
const GRAPH_COMMIT_METADATA_FORMAT = `${GRAPH_COMMIT_METADATA_FIELDS.join("%x00")}%x00`;
const SCM_STRUCTURED_OUTPUT_LIMIT = 512 * 1024;
export const SCM_READ_TIMEOUT_MS = 30_000;
const SCM_COMMIT_DIFF_OUTPUT_LIMIT = 512 * 1024;
const SCM_SERIALIZED_RESULT_LIMIT = 1_500_000;
const GRAPH_REF_CONTROL_CHAR_PATTERN = /[\x00-\x1f\x7f]/;
const GRAPH_HASH_PATTERN = /^[0-9a-f]{7,64}$/i;

interface ScmRuntimeDependencies {
  runCommand?: ScmCommandRunner;
}

interface ScmGraphArgs {
  cwd?: string;
  limit?: number;
  skip?: number;
  scope?: "current" | "all" | string;
  refs?: string[];
  includeRepositoryState?: boolean;
}

function emptyGraphWorkingTree() {
  return {
    staged: 0,
    unstaged: 0,
    untracked: 0,
    conflicts: 0,
  };
}

function failedScmGraph(stderr: string): GraphResult {
  return {
    ok: false,
    commits: [],
    head: null,
    headHash: null,
    availableRefs: [],
    workingTree: emptyGraphWorkingTree(),
    workingTreeAvailable: false,
    worktreePathByBranch: {},
    worktreePathsAvailable: false,
    hasMore: false,
    stderr,
  };
}

function isSafeGraphRevision(value: string) {
  return (
    Boolean(value) &&
    !value.startsWith("-") &&
    !GRAPH_REF_CONTROL_CHAR_PATTERN.test(value)
  );
}

function resolveGraphRevisionArgs(
  args: ScmGraphArgs,
): { ok: true; revisions: string[] } | { ok: false; stderr: string } {
  const requestedRefs = args.refs?.map((ref) => ref.trim()) ?? [];
  if (requestedRefs.some((ref) => !isSafeGraphRevision(ref))) {
    return {
      ok: false,
      stderr:
        "Commit graph refs must not be empty, option-like, or contain control characters.",
    };
  }
  if (requestedRefs.length > 0) {
    return { ok: true, revisions: [...new Set(requestedRefs)] };
  }

  const scope = (args.scope ?? "all").trim();
  if (scope === "all") {
    // Only the refs the graph can label. `--all` would also follow hidden refs
    // such as Stave's `refs/stave/*` snapshots, prefetch refs, notes and stash.
    // HEAD keeps a detached checkout visible; `--ignore-missing` drops it when
    // it is unborn (a new repository or an orphan branch) instead of failing.
    return {
      ok: true,
      revisions: ["--ignore-missing", "--branches", "--remotes", "--tags", "HEAD"],
    };
  }
  if (scope === "current") {
    return { ok: true, revisions: ["HEAD"] };
  }
  if (!isSafeGraphRevision(scope)) {
    return {
      ok: false,
      stderr:
        "Commit graph scope must not be empty, option-like, or contain control characters.",
    };
  }
  return { ok: true, revisions: [scope] };
}

function commandStderr(results: Array<{ stderr?: string }>, fallback = "") {
  const stderr = results
    .map((result) => result.stderr?.trim() ?? "")
    .filter(Boolean)
    .join("\n")
    .trim();
  return stderr || fallback;
}

function commandOutputWasTruncated(
  results: Array<{ stdoutTruncated?: boolean }>,
) {
  return results.some((result) => result.stdoutTruncated === true);
}

function serializedResultIsTooLarge(value: unknown) {
  return (
    Buffer.byteLength(JSON.stringify(value), "utf8") >
    SCM_SERIALIZED_RESULT_LIMIT
  );
}

function normalizeHeadHash(stdout: string) {
  const hash = stdout.trim();
  return GRAPH_HASH_PATTERN.test(hash) ? hash : null;
}

export async function getScmGraph(
  args: ScmGraphArgs,
  dependencies: ScmRuntimeDependencies = {},
): Promise<GraphResult> {
  if (
    (args.limit !== undefined &&
      (!Number.isInteger(args.limit) || args.limit < 1)) ||
    (args.skip !== undefined && (!Number.isInteger(args.skip) || args.skip < 0))
  ) {
    return failedScmGraph(
      "Commit graph limit and skip must be non-negative integers.",
    );
  }

  const limit = Math.min(2000, args.limit ?? 500);
  const skip = args.skip ?? 0;
  const revisionResult = resolveGraphRevisionArgs(args);
  if (!revisionResult.ok) {
    return failedScmGraph(revisionResult.stderr);
  }

  const runCommand = dependencies.runCommand ?? runCommandArgs;
  const includeRepositoryState = args.includeRepositoryState !== false;
  const commandOptions = {
    cwd: args.cwd,
    maxOutputChars: SCM_STRUCTURED_OUTPUT_LIMIT,
    timeoutMs: SCM_READ_TIMEOUT_MS,
  };
  const skippedRepositoryStateResult = {
    ok: false,
    code: 0,
    stdout: "",
    stderr: "",
    stdoutTruncated: false,
  };
  const [
    logResult,
    refsResult,
    branchResult,
    headHashResult,
    statusResult,
    worktreeResult,
  ] = await Promise.all([
    runCommand({
      command: "git",
      commandArgs: [
        "log",
        "--parents",
        "--date-order",
        "--no-decorate",
        `--skip=${skip}`,
        "-n",
        String(limit + 1),
        "-z",
        `--pretty=format:${GRAPH_LOG_FORMAT}`,
        ...revisionResult.revisions,
      ],
      ...commandOptions,
    }),
    runCommand({
      command: "git",
      commandArgs: [
        "for-each-ref",
        `--format=${GRAPH_REF_FORMAT}`,
        "refs/heads",
        "refs/remotes",
        "refs/tags",
      ],
      ...commandOptions,
    }),
    includeRepositoryState
      ? runCommand({
          command: "git",
          commandArgs: ["symbolic-ref", "--quiet", "--short", "HEAD"],
          ...commandOptions,
        })
      : Promise.resolve(skippedRepositoryStateResult),
    includeRepositoryState
      ? runCommand({
          command: "git",
          commandArgs: ["rev-parse", "--verify", "HEAD"],
          ...commandOptions,
        })
      : Promise.resolve(skippedRepositoryStateResult),
    includeRepositoryState
      ? runCommand({
          command: "git",
          commandArgs: [
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=all",
          ],
          ...commandOptions,
        })
      : Promise.resolve(skippedRepositoryStateResult),
    includeRepositoryState
      ? runCommand({
          command: "git",
          commandArgs: ["worktree", "list", "--porcelain"],
          ...commandOptions,
        })
      : Promise.resolve(skippedRepositoryStateResult),
  ]);

  const graphCommands = includeRepositoryState
    ? [
        logResult,
        refsResult,
        branchResult,
        headHashResult,
        statusResult,
        worktreeResult,
      ]
    : [logResult, refsResult];
  if (logResult.stdoutTruncated) {
    return failedScmGraph(
      "This history page is too large to load safely. Narrow the branch filter and try again.",
    );
  }
  if (refsResult.stdoutTruncated) {
    return failedScmGraph(
      "This repository has too many refs to load safely in the commit graph.",
    );
  }
  if (branchResult.stdoutTruncated || headHashResult.stdoutTruncated) {
    return failedScmGraph("Git returned oversized HEAD metadata.");
  }
  const optionalMetadataWarnings = includeRepositoryState
    ? [
        statusResult.stdoutTruncated
          ? "Working tree summary omitted because it is too large."
          : "",
        worktreeResult.stdoutTruncated
          ? "Worktree locations omitted because they are too large."
          : "",
      ].filter(Boolean)
    : [];

  const head = branchResult.ok ? branchResult.stdout.trim() || null : null;
  const headHash = headHashResult.ok
    ? normalizeHeadHash(headHashResult.stdout)
    : null;
  const repositoryRefs = refsResult.ok
    ? parseGraphRefs(refsResult.stdout, { head, headHash })
    : [];
  const parsedCommits = logResult.ok ? parseGraphLog(logResult.stdout) : [];
  const hasMore = parsedCommits.length > limit;
  const commits = attachGraphRefs(
    hasMore ? parsedCommits.slice(0, limit) : parsedCommits,
    repositoryRefs,
  );

  const result: GraphResult = {
    ok: logResult.ok && refsResult.ok,
    commits,
    head,
    headHash,
    availableRefs: repositoryRefs,
    workingTree:
      statusResult.ok && !statusResult.stdoutTruncated
        ? parseGraphWorkingTreeStatus(statusResult.stdout)
        : emptyGraphWorkingTree(),
    workingTreeAvailable:
      includeRepositoryState &&
      statusResult.ok &&
      !statusResult.stdoutTruncated,
    worktreePathByBranch:
      worktreeResult.ok && !worktreeResult.stdoutTruncated
        ? parseWorktreePathByBranch({ stdout: worktreeResult.stdout })
        : {},
    worktreePathsAvailable:
      includeRepositoryState &&
      worktreeResult.ok &&
      !worktreeResult.stdoutTruncated,
    hasMore,
    stderr: [commandStderr(graphCommands), ...optionalMetadataWarnings]
      .filter(Boolean)
      .join("\n"),
  };
  return serializedResultIsTooLarge(result)
    ? failedScmGraph(
        "Repository history is too large to send safely. Narrow the branch filter and try again.",
      )
    : result;
}

function isValidGraphCommitHash(hash: string) {
  return GRAPH_HASH_PATTERN.test(hash);
}

function buildGraphCommitFileCommandPlan(hash: string) {
  // Keep both machine-readable diff streams on the same tree comparison so
  // their records can be paired without relying on display-formatted paths.
  const commonArgs = [
    "diff-tree",
    "-r",
    "--root",
    "--no-commit-id",
    "--diff-merges=first-parent",
    "-M",
    "-C",
    "-z",
  ];
  const commandFor = (outputMode: "--name-status" | "--numstat") => [
    ...commonArgs,
    outputMode,
    hash,
  ];
  return {
    nameStatus: commandFor("--name-status"),
    numstat: commandFor("--numstat"),
  };
}

function buildGraphCommitDetailCommandPlan(hash: string) {
  return {
    metadata: [
      "show",
      "--no-patch",
      `--format=format:${GRAPH_COMMIT_METADATA_FORMAT}`,
      hash,
    ],
    ...buildGraphCommitFileCommandPlan(hash),
  };
}

export async function getScmCommitDetails(
  args: { hash: string; cwd?: string },
  dependencies: ScmRuntimeDependencies = {},
): Promise<GraphCommitDetailsResult> {
  const hash = args.hash.trim();
  if (!isValidGraphCommitHash(hash)) {
    return {
      ok: false,
      details: null,
      stderr: "A valid commit hash is required.",
    };
  }

  const runCommand = dependencies.runCommand ?? runCommandArgs;
  const commandOptions = {
    cwd: args.cwd,
    maxOutputChars: SCM_STRUCTURED_OUTPUT_LIMIT,
    timeoutMs: SCM_READ_TIMEOUT_MS,
  };
  const commandPlan = buildGraphCommitDetailCommandPlan(hash);
  const runPlannedCommand = (commandArgs: string[]) =>
    runCommand({ command: "git", commandArgs, ...commandOptions });
  const [metadataResult, nameStatusResult, numstatResult] = await Promise.all([
    runPlannedCommand(commandPlan.metadata),
    runPlannedCommand(commandPlan.nameStatus),
    runPlannedCommand(commandPlan.numstat),
  ]);

  const detailCommands = [metadataResult, nameStatusResult, numstatResult];
  if (commandOutputWasTruncated(detailCommands)) {
    return {
      ok: false,
      details: null,
      stderr:
        "Commit details are too large to load safely. Inspect this commit with Git directly.",
    };
  }
  const commandsOk =
    metadataResult.ok && nameStatusResult.ok && numstatResult.ok;
  const details = commandsOk
    ? buildGraphCommitDetails({
        metadataStdout: metadataResult.stdout,
        nameStatusStdout: nameStatusResult.stdout,
        numstatStdout: numstatResult.stdout,
      })
    : null;

  const result: GraphCommitDetailsResult = {
    ok: commandsOk && details !== null,
    details,
    stderr: commandStderr(
      detailCommands,
      commandsOk && !details ? "Failed to parse commit details." : "",
    ),
  };
  return serializedResultIsTooLarge(result)
    ? {
        ok: false,
        details: null,
        stderr:
          "Commit details are too large to send safely. Inspect this commit with Git directly.",
      }
    : result;
}

export async function getScmCommitFiles(
  args: { hash: string; cwd?: string },
  dependencies: ScmRuntimeDependencies = {},
): Promise<{ ok: boolean; files: GraphFileChange[]; stderr: string }> {
  const hash = args.hash.trim();
  if (!isValidGraphCommitHash(hash)) {
    return {
      ok: false,
      files: [],
      stderr: "A valid commit hash is required.",
    };
  }

  const runCommand = dependencies.runCommand ?? runCommandArgs;
  const commandOptions = {
    cwd: args.cwd,
    maxOutputChars: SCM_STRUCTURED_OUTPUT_LIMIT,
    timeoutMs: SCM_READ_TIMEOUT_MS,
  };
  const commandPlan = buildGraphCommitFileCommandPlan(hash);
  const runPlannedCommand = (commandArgs: string[]) =>
    runCommand({ command: "git", commandArgs, ...commandOptions });
  const [nameStatusResult, numstatResult] = await Promise.all([
    runPlannedCommand(commandPlan.nameStatus),
    runPlannedCommand(commandPlan.numstat),
  ]);
  const fileCommands = [nameStatusResult, numstatResult];
  if (commandOutputWasTruncated(fileCommands)) {
    return {
      ok: false,
      files: [],
      stderr:
        "The commit file list is too large to load safely. Inspect this commit with Git directly.",
    };
  }
  const ok = nameStatusResult.ok && numstatResult.ok;
  const files = ok
    ? mergeGraphFileChanges({
        nameStatus: parseGraphNameStatus(nameStatusResult.stdout),
        numstat: parseGraphNumstat(numstatResult.stdout),
      })
    : [];

  const result = {
    ok,
    files,
    stderr: commandStderr(fileCommands),
  };
  return serializedResultIsTooLarge(result)
    ? {
        ok: false,
        files: [],
        stderr:
          "The commit file list is too large to send safely. Inspect this commit with Git directly.",
      }
    : result;
}

export async function getScmCommitDiff(
  args: {
    hash: string;
    path: string;
    oldPath?: string;
    cwd?: string;
  },
  dependencies: ScmRuntimeDependencies = {},
) {
  const hash = args.hash.trim();
  // Whitespace belongs to the file name, including at either end.
  const { path, oldPath } = args;
  const invalidPath = (value: string) =>
    !value || value.length > 4096 || value.includes("\0");
  if (
    !isValidGraphCommitHash(hash) ||
    invalidPath(path) ||
    (oldPath !== undefined && invalidPath(oldPath))
  ) {
    return {
      ok: false,
      oldContent: "",
      newContent: "",
      stderr: "A valid commit hash and file path are required.",
    };
  }

  const runCommand = dependencies.runCommand ?? runCommandArgs;
  const commandOptions = {
    cwd: args.cwd,
    maxOutputChars: SCM_COMMIT_DIFF_OUTPUT_LIMIT,
    timeoutMs: SCM_READ_TIMEOUT_MS,
  };
  const [newResult, oldResult] = await Promise.all([
    runCommand({
      command: "git",
      commandArgs: ["show", `${hash}:${path}`],
      ...commandOptions,
    }),
    runCommand({
      command: "git",
      commandArgs: ["show", `${hash}^:${oldPath || path}`],
      ...commandOptions,
    }),
  ]);
  if (commandOutputWasTruncated([newResult, oldResult])) {
    return {
      ok: false,
      oldContent: "",
      newContent: "",
      stderr:
        "This file is too large to open safely in the built-in diff viewer.",
    };
  }

  const ok = newResult.ok || oldResult.ok;
  const result = {
    ok,
    oldContent: oldResult.ok ? oldResult.stdout : "",
    newContent: newResult.ok ? newResult.stdout : "",
    stderr: ok
      ? ""
      : commandStderr(
          [newResult, oldResult],
          "The file does not exist in this commit or its first parent.",
        ),
  };
  return serializedResultIsTooLarge(result)
    ? {
        ok: false,
        oldContent: "",
        newContent: "",
        stderr:
          "This file is too large to send safely to the built-in diff viewer.",
      }
    : result;
}

export async function getScmHistory(args: { cwd?: string; limit?: number }) {
  const limit = Math.max(1, Math.min(50, args.limit ?? 20));
  const result = await runCommandArgs({
    command: "git",
    commandArgs: [
      "log",
      "-n",
      String(limit),
      "--pretty=format:%h%x09%ad%x09%s",
      "--date=relative",
    ],
    cwd: args.cwd,
    timeoutMs: SCM_READ_TIMEOUT_MS,
  });
  const items = result.ok
    ? result.stdout
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const [hash = "", relativeDate = "", subject = ""] = line.split("\t");
          return { hash, relativeDate, subject };
        })
    : [];

  return { ok: result.ok, items, stderr: result.stderr };
}

export async function listScmBranches(
  args: { cwd?: string; refreshRemote?: boolean },
  dependencies: ScmRuntimeDependencies = {},
) {
  const runCommand = dependencies.runCommand ?? runCommandArgs;
  const refreshResult = args.refreshRemote
    ? await runCommand({
        command: "git",
        commandArgs: ["fetch", "--all", "--prune"],
        cwd: args.cwd,
      })
    : null;

  const [listResult, listRemoteResult, currentResult, worktreeResult] =
    await Promise.all([
      runCommand({
        command: "git",
        commandArgs: ["branch", "--format=%(refname:short)|%(upstream:track)"],
        cwd: args.cwd,
      }),
      runCommand({
        command: "git",
        commandArgs: ["branch", "-r", "--format=%(refname:short)"],
        cwd: args.cwd,
      }),
      runCommand({
        command: "git",
        commandArgs: ["rev-parse", "--abbrev-ref", "HEAD"],
        cwd: args.cwd,
      }),
      runCommand({
        command: "git",
        commandArgs: ["worktree", "list", "--porcelain"],
        cwd: args.cwd,
      }),
    ]);

  return {
    ok:
      listResult.ok &&
      currentResult.ok &&
      (!args.refreshRemote || refreshResult?.ok === true),
    current: currentResult.ok ? currentResult.stdout.trim() : "unknown",
    branches: listResult.ok
      ? listResult.stdout
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .filter((line) => !line.endsWith("|[gone]"))
          .map((line) => line.split("|")[0] ?? line)
      : [],
    remoteBranches: listRemoteResult.ok
      ? listRemoteResult.stdout
          .split("\n")
          .map((name) => name.trim())
          .filter(
            (name) =>
              Boolean(name) && name.includes("/") && !name.endsWith("/HEAD"),
          )
      : [],
    worktreePathByBranch: worktreeResult.ok
      ? parseWorktreePathByBranch({ stdout: worktreeResult.stdout })
      : {},
    stderr: commandStderr([
      listResult,
      listRemoteResult,
      currentResult,
      worktreeResult,
      ...(refreshResult ? [refreshResult] : []),
    ]),
  };
}

async function assertScmBranchMatches(args: { cwd?: string; branch?: string }) {
  const expectedBranch = args.branch?.trim();
  if (!expectedBranch) {
    return { ok: true, currentBranch: "" };
  }

  const currentResult = await runCommandArgs({
    command: "git",
    commandArgs: ["rev-parse", "--abbrev-ref", "HEAD"],
    cwd: args.cwd,
  });
  if (!currentResult.ok) {
    return {
      ok: false,
      currentBranch: "",
      stderr: currentResult.stderr || "Failed to detect current branch.",
    };
  }

  const currentBranch = currentResult.stdout.trim();
  if (currentBranch !== expectedBranch) {
    return {
      ok: false,
      currentBranch,
      stderr: `Workspace is on "${currentBranch}", not "${expectedBranch}".`,
    };
  }

  return { ok: true, currentBranch };
}

export async function fetchScmBranch(args: { cwd?: string; branch?: string }) {
  const branchCheck = await assertScmBranchMatches(args);
  if (!branchCheck.ok) {
    return {
      ok: false,
      code: -1,
      stdout: "",
      stderr: branchCheck.stderr || "Branch does not match current checkout.",
    };
  }

  return runCommandArgs({
    command: "git",
    commandArgs: ["fetch", "--all", "--prune"],
    cwd: args.cwd,
  });
}

export function createScmBranch(args: {
  name: string;
  cwd?: string;
  from?: string;
}) {
  const name = args.name.trim();
  if (!name) {
    return Promise.resolve({
      ok: false,
      code: -1,
      stdout: "",
      stderr: "Branch name is required.",
    });
  }
  const fromRef = args.from?.trim();
  return runCommandArgs({
    command: "git",
    commandArgs: ["branch", name, ...(fromRef ? [fromRef] : [])],
    cwd: args.cwd,
  });
}

export function buildCheckoutScmBranchArgs(name: string) {
  if (name.startsWith("refs/remotes/")) {
    const remoteBranch = name.slice("refs/remotes/".length);
    const separator = remoteBranch.indexOf("/");
    const localBranch =
      separator === -1 ? remoteBranch : remoteBranch.slice(separator + 1);
    return ["checkout", "--track", "-b", localBranch, name];
  }
  if (name.startsWith("refs/tags/")) {
    return ["checkout", "--detach", name];
  }
  if (name.startsWith("refs/heads/")) {
    return ["checkout", name.slice("refs/heads/".length)];
  }
  return ["checkout", name];
}

export function checkoutScmBranch(args: { name: string; cwd?: string }) {
  const name = args.name.trim();
  if (!name) {
    return Promise.resolve({
      ok: false,
      code: -1,
      stdout: "",
      stderr: "Branch name is required.",
    });
  }
  return runCommandArgs({
    command: "git",
    commandArgs: buildCheckoutScmBranchArgs(name),
    cwd: args.cwd,
  });
}

export async function pullScmBranch(args: { cwd?: string; branch?: string }) {
  const branchCheck = await assertScmBranchMatches(args);
  if (!branchCheck.ok) {
    return {
      ok: false,
      code: -1,
      stdout: "",
      stderr: branchCheck.stderr || "Branch does not match current checkout.",
    };
  }

  return runCommandArgs({
    command: "git",
    commandArgs: ["pull", "--ff-only"],
    cwd: args.cwd,
  });
}

const ORIGIN_DEFAULT_BRANCH_CANDIDATES = ["main", "master"] as const;

/**
 * Resolve the remote default branch ref, preferring `origin/main` and falling back to `origin/master`.
 * Assumes `git fetch` already ran, so it only inspects local remote-tracking refs.
 */
export async function resolveOriginDefaultRef(args: {
  cwd?: string;
  runCommand?: ScmCommandRunner;
}) {
  const runCommand = args.runCommand ?? runCommandArgs;
  const failures: string[] = [];

  for (const candidate of ORIGIN_DEFAULT_BRANCH_CANDIDATES) {
    const result = await runCommand({
      command: "git",
      commandArgs: [
        "rev-parse",
        "--verify",
        "--quiet",
        `refs/remotes/origin/${candidate}`,
      ],
      cwd: args.cwd,
    });
    if (result.ok) {
      return { ok: true, ref: `origin/${candidate}`, stderr: "" };
    }
    if (result.stderr) {
      failures.push(result.stderr);
    }
  }

  return {
    ok: false,
    ref: "",
    stderr: [
      `Neither "origin/main" nor "origin/master" is available.`,
      ...failures,
    ]
      .join("\n")
      .trim(),
  };
}

/**
 * Fetch `origin` and detach HEAD onto its default branch without creating or moving a local branch.
 * Refuses to run while the working tree is dirty so uncommitted work is never carried onto a detached HEAD.
 */
export async function checkoutDefaultBranchDetached(args: {
  cwd?: string;
  runCommand?: ScmCommandRunner;
}): Promise<DetachedCheckoutResult> {
  const runCommand = args.runCommand ?? runCommandArgs;

  const fetchResult = await runCommand({
    command: "git",
    commandArgs: ["fetch", "origin", "--prune"],
    cwd: args.cwd,
  });
  if (!fetchResult.ok) {
    return {
      ok: false,
      code: fetchResult.code,
      stdout: fetchResult.stdout,
      stderr: fetchResult.stderr || "git fetch origin --prune failed.",
      ref: "",
      head: "",
    };
  }

  const refResult = await resolveOriginDefaultRef({
    cwd: args.cwd,
    runCommand,
  });
  if (!refResult.ok) {
    return {
      ok: false,
      code: -1,
      stdout: "",
      stderr: refResult.stderr,
      ref: "",
      head: "",
    };
  }

  const statusResult = await runCommand({
    command: "git",
    commandArgs: GIT_STATUS_PORCELAIN_ALL_UNTRACKED_ARGS,
    cwd: args.cwd,
  });
  if (!statusResult.ok) {
    return {
      ok: false,
      code: statusResult.code,
      stdout: statusResult.stdout,
      stderr: statusResult.stderr || "Failed to inspect the working tree.",
      ref: refResult.ref,
      head: "",
    };
  }
  if (statusResult.stdout.trim()) {
    return {
      ok: false,
      code: -1,
      stdout: statusResult.stdout,
      stderr: `Cannot detach onto ${refResult.ref} while the working tree has uncommitted changes.`,
      ref: refResult.ref,
      head: "",
    };
  }

  const checkoutResult = await runCommand({
    command: "git",
    commandArgs: ["checkout", "--detach", refResult.ref],
    cwd: args.cwd,
  });
  if (!checkoutResult.ok) {
    return {
      ok: false,
      code: checkoutResult.code,
      stdout: checkoutResult.stdout,
      stderr:
        checkoutResult.stderr ||
        `git checkout --detach ${refResult.ref} failed.`,
      ref: refResult.ref,
      head: "",
    };
  }

  const headResult = await runCommand({
    command: "git",
    commandArgs: ["rev-parse", "--short", "HEAD"],
    cwd: args.cwd,
  });

  return {
    ok: true,
    code: 0,
    stdout: checkoutResult.stdout,
    stderr: checkoutResult.stderr,
    ref: refResult.ref,
    head: headResult.ok ? headResult.stdout.trim() : "",
  };
}

function runScmBranchCommand(args: {
  value: string;
  cwd?: string;
  args: (value: string) => string[];
  requiredMessage: string;
}) {
  const value = args.value.trim();
  if (!value) {
    return Promise.resolve({
      ok: false,
      code: -1,
      stdout: "",
      stderr: args.requiredMessage,
    });
  }
  return runCommandArgs({
    command: "git",
    commandArgs: args.args(value),
    cwd: args.cwd,
  });
}

export function mergeScmBranch(args: { branch: string; cwd?: string }) {
  return runScmBranchCommand({
    value: args.branch,
    cwd: args.cwd,
    args: (value) => ["merge", value],
    requiredMessage: "Branch name is required.",
  });
}

export function rebaseScmBranch(args: { branch: string; cwd?: string }) {
  return runScmBranchCommand({
    value: args.branch,
    cwd: args.cwd,
    args: (value) => ["rebase", value],
    requiredMessage: "Branch name is required.",
  });
}

export function cherryPickScmCommit(args: { commit: string; cwd?: string }) {
  return runScmBranchCommand({
    value: args.commit,
    cwd: args.cwd,
    args: (value) => ["cherry-pick", value],
    requiredMessage: "Commit hash is required.",
  });
}

export function revertScmCommit(args: { commit: string; cwd?: string }) {
  return runScmBranchCommand({
    value: args.commit,
    cwd: args.cwd,
    args: (value) => ["revert", "--no-edit", value],
    requiredMessage: "Commit hash is required.",
  });
}

export function resetScmCommit(args: {
  commit: string;
  mode: "soft" | "mixed" | "hard";
  cwd?: string;
}) {
  const mode =
    args.mode === "soft" || args.mode === "hard" ? args.mode : "mixed";
  return runScmBranchCommand({
    value: args.commit,
    cwd: args.cwd,
    args: (value) => ["reset", `--${mode}`, value],
    requiredMessage: "Commit hash is required.",
  });
}

/**
 * Build the `git tag` argument vector.
 *
 * When no message is supplied the UI wants a lightweight tag, so we pass
 * `--no-sign` explicitly. Without it, a user's `tag.gpgsign=true` git config
 * turns the bare `git tag <name>` into a signed/annotated tag, which then fails
 * with "fatal: no tag message?" because no `-m` was given.
 */
export function buildCreateTagArgs(args: {
  name: string;
  commit?: string;
  message?: string;
}): string[] {
  const name = args.name.trim();
  const target = args.commit?.trim();
  const message = args.message?.trim();
  const commandArgs = ["tag"];
  if (message) {
    commandArgs.push("-a", name, "-m", message);
  } else {
    commandArgs.push("--no-sign", name);
  }
  if (target) {
    commandArgs.push(target);
  }
  return commandArgs;
}

export function createScmTag(args: {
  name: string;
  commit?: string;
  message?: string;
  cwd?: string;
}) {
  const name = args.name.trim();
  if (!name) {
    return Promise.resolve({
      ok: false,
      code: -1,
      stdout: "",
      stderr: "Tag name is required.",
    });
  }
  return runCommandArgs({
    command: "git",
    commandArgs: buildCreateTagArgs(args),
    cwd: args.cwd,
  });
}

export function deleteScmTag(args: { name: string; cwd?: string }) {
  return runScmBranchCommand({
    value: args.name,
    cwd: args.cwd,
    args: (value) => ["tag", "-d", value],
    requiredMessage: "Tag name is required.",
  });
}

export function renameScmBranch(args: {
  from: string;
  to: string;
  cwd?: string;
}) {
  const from = args.from.trim();
  const to = args.to.trim();
  if (!from || !to) {
    return Promise.resolve({
      ok: false,
      code: -1,
      stdout: "",
      stderr: "Both branch names are required.",
    });
  }
  return runCommandArgs({
    command: "git",
    commandArgs: ["branch", "-m", from, to],
    cwd: args.cwd,
  });
}

export function deleteScmBranch(args: {
  name: string;
  force?: boolean;
  cwd?: string;
}) {
  const flag = args.force ? "-D" : "-d";
  return runScmBranchCommand({
    value: args.name,
    cwd: args.cwd,
    args: (value) => ["branch", flag, value],
    requiredMessage: "Branch name is required.",
  });
}

export async function pushScmBranch(args: {
  branch?: string;
  remote?: string;
  force?: boolean;
  cwd?: string;
}) {
  const remote = (args.remote ?? "origin").trim();
  const branch = args.branch?.trim();
  let refspec = branch;
  const branchName = branch?.replace(/^refs\/heads\//, "") ?? await resolveCurrentScmBranch(args);
  if (branchName) {
    const upstream = await runCommandArgs({
      command: "git",
      commandArgs: ["config", "--get", `branch.${branchName}.remote`],
      cwd: args.cwd,
    });
    if (upstream.ok && /^stave-pr-\d+$/.test(upstream.stdout.trim())) {
      return {
        ok: false, code: -1, stdout: "",
        // i18n-ignore: diagnostic fallback for non-renderer callers
        stderr: "Pushing from a fork pull request workspace is disabled.",
        reason: "fork-pr-read-only" as const,
      };
    }
    if (upstream.ok && upstream.stdout.trim() === remote) {
      const linked = await runCommandArgs({
        command: "git",
        commandArgs: ["config", "--get", `branch.${branchName}.stave-pr-url`],
        cwd: args.cwd,
      });
      if (linked.ok) {
        const merge = await runCommandArgs({
          command: "git",
          commandArgs: ["config", "--get", `branch.${branchName}.merge`],
          cwd: args.cwd,
        });
        const head = merge.stdout.trim();
        if (merge.ok && head.startsWith("refs/heads/")) refspec = `refs/heads/${branchName}:${head}`;
      }
    }

  }
  return runCommandArgs({
    command: "git",
    commandArgs: [
      "push",
      ...(args.force ? ["--force-with-lease"] : []),
      remote,
      ...(refspec ? [refspec] : []),
    ],
    cwd: args.cwd,
  });
}

/** The branch's pull request body, for an explicit, user-initiated edit. */
export async function readScmPrBody(args: {
  cwd?: string;
  runCommand?: ScmCommandRunner;
}): Promise<{ ok: true; body: string; url: string; state: string } | { ok: false; stderr: string }> {
  const run = args.runCommand ?? runCommandArgs;
  const authResult = await ensureGhAuth({ cwd: args.cwd, runCommand: args.runCommand });
  if (!authResult.ok) return { ok: false, stderr: describeGhAuthFailure(authResult) };
  const result = await run({
    command: "gh",
    commandArgs: ["pr", "view", "--json", "body,url,state"],
    cwd: args.cwd,
  });
  invalidateCachedGhAuthOnFailure(result, args.cwd);
  if (!result.ok) {
    return {
      ok: false,
      stderr: /no pull requests found|no open pull requests/i.test(result.stderr)
        ? "This branch has no pull request."
        : result.stderr.trim() || "Failed to read the pull request.",
    };
  }
  try {
    const parsed = JSON.parse(result.stdout) as { body?: unknown; url?: unknown; state?: unknown };
    return {
      ok: true,
      body: typeof parsed.body === "string" ? parsed.body : "",
      url: typeof parsed.url === "string" ? parsed.url : "",
      state: typeof parsed.state === "string" ? parsed.state : "",
    };
  } catch {
    return { ok: false, stderr: "Failed to parse the pull request." };
  }
}

export async function updateScmPrBody(args: {
  cwd?: string;
  body: string;
  runCommand?: ScmCommandRunner;
}): Promise<{ ok: true } | { ok: false; stderr: string }> {
  const run = args.runCommand ?? runCommandArgs;
  const result = await run({
    command: "gh",
    commandArgs: ["pr", "edit", "--body", args.body],
    cwd: args.cwd,
  });
  invalidateCachedGhAuthOnFailure(result, args.cwd);
  return result.ok
    ? { ok: true }
    : { ok: false, stderr: result.stderr.trim() || "Failed to update the pull request." };
}

// An explicit top-bar target must be a PR URL, never a gh option or a branch name.
export function isPrActionUrl(url: unknown): url is string {
  return typeof url === "string" &&
    /^https:\/\/[a-z0-9.-]+\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/i.test(url) &&
    parseGitRemoteRepository(url) !== null;
}

export async function setScmPrReady(args: { cwd?: string; prUrl?: string; runCommand?: ScmCommandRunner }) {
  if (args.prUrl !== undefined && !isPrActionUrl(args.prUrl)) {
    return { ok: false, stderr: "Invalid pull request URL." };
  }
  const authResult = await ensureGhAuth({ cwd: args.cwd, runCommand: args.runCommand });
  if (!authResult.ok) {
    return { ok: false, stderr: describeGhAuthFailure(authResult) };
  }
  const result = await (args.runCommand ?? runCommandArgs)({
    command: "gh",
    commandArgs: ["pr", "ready", ...(args.prUrl ? [args.prUrl] : [])],
    cwd: args.cwd,
  });
  invalidateCachedGhAuthOnFailure(result, args.cwd);
  return result;
}

interface PullRequestMergeSnapshot {
  state: string;
  mergedAt: string | null;
  headRefName: string;
  headRefOid: string;
  isCrossRepository: boolean | null;
}

async function readPullRequestMergeSnapshot(args: {
  cwd?: string;
  prUrl?: string;
  run: ScmCommandRunner;
}): Promise<PullRequestMergeSnapshot | null> {
  const result = await args.run({
    command: "gh",
    commandArgs: ["pr", "view", ...(args.prUrl ? [args.prUrl] : []), "--json",
      args.prUrl ? "state,mergedAt,headRefName,headRefOid,isCrossRepository" : "state,mergedAt,headRefName"],
    cwd: args.cwd,
  });
  if (!result.ok) {
    return null;
  }
  try {
    const raw = JSON.parse(result.stdout) as Record<string, unknown>;
    return {
      state: typeof raw.state === "string" ? raw.state : "",
      mergedAt: typeof raw.mergedAt === "string" ? raw.mergedAt : null,
      headRefName: typeof raw.headRefName === "string" ? raw.headRefName : "",
      headRefOid: typeof raw.headRefOid === "string" ? raw.headRefOid : "",
      isCrossRepository: typeof raw.isCrossRepository === "boolean" ? raw.isCrossRepository : null,
    };
  } catch {
    return null;
  }
}

export function isPullRequestMergedSnapshot(
  snapshot: PullRequestMergeSnapshot | null,
) {
  return Boolean(snapshot && (snapshot.state === "MERGED" || snapshot.mergedAt));
}

export interface DirectPullRequestMergeResult {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
  merged: boolean;
  mergeMethod: ConcretePrMergeMethod;
  remoteBranchDeleted: boolean;
  warning?: string;
}

async function readOriginPushUrls(args: { cwd?: string; run: ScmCommandRunner }) {
  const result = await args.run({ command: "git", commandArgs: ["remote", "get-url", "--push", "--all", "origin"], cwd: args.cwd });
  return result.ok && !result.stdoutTruncated ? [...new Set(result.stdout.trim().split(/\r?\n/).filter(Boolean))] : [];
}

async function readOriginPushRepository(args: { cwd?: string; run: ScmCommandRunner }) {
  const urls = await readOriginPushUrls(args);
  const repo = urls.length === 1 ? parseGitRemoteRepository(urls[0]!) : null;
  return repo && `${repo.host}/${repo.owner}/${repo.name}`;
}

async function explicitMergeCleanupLease(
  args: { cwd?: string; prUrl: string; expectedHeadOid?: string | null; run: ScmCommandRunner },
  snapshot: PullRequestMergeSnapshot,
) {
  if (!isPullRequestMergedSnapshot(snapshot) || snapshot.isCrossRepository !== false ||
      !GIT_OID_PATTERN.test(snapshot.headRefOid) || snapshot.headRefOid !== args.expectedHeadOid) return null;
  const target = parseGitRemoteRepository(args.prUrl);
  if (!target || await readOriginPushRepository(args) !== `${target.host}/${target.owner}/${target.name}`) return null;
  const branch = await resolveCurrentScmBranch({ cwd: args.cwd, runCommand: args.run });
  if (branch !== snapshot.headRefName) return null;
  return `--force-with-lease=refs/heads/${branch}:${snapshot.headRefOid}`;
}

/**
 * Merges the current branch's PR and reports the *GitHub* outcome. `gh` runs in
 * a linked worktree here, so any local cleanup it attempts after the merge can
 * fail (the base branch is checked out elsewhere); a non-zero exit therefore
 * is not proof that the merge failed and is re-checked against the PR state.
 */
async function runDirectPullRequestMerge(args: {
  method: ConcretePrMergeMethod;
  cwd?: string;
  expectedHeadOid?: string | null;
  prUrl?: string;
  deleteRemoteBranch?: boolean;
  run: ScmCommandRunner;
}): Promise<DirectPullRequestMergeResult> {
  const mergeResult = await args.run({
    command: "gh",
    commandArgs: buildMergePullRequestArgs(args.method, {
      matchHeadCommit: args.expectedHeadOid,
      prUrl: args.prUrl,
    }),
    cwd: args.cwd,
  });
  invalidateCachedGhAuthOnFailure(mergeResult, args.cwd);
  const mergeDetail = `${mergeResult.stderr}\n${mergeResult.stdout}`.trim();

  const snapshot = await readPullRequestMergeSnapshot(args);
  let warning: string | undefined;
  if (!mergeResult.ok) {
    if (!isPullRequestMergedSnapshot(snapshot)) {
      return {
        ok: false,
        code: mergeResult.code,
        stdout: mergeResult.stdout,
        stderr: mergeDetail || "gh pr merge failed.",
        merged: false,
        mergeMethod: args.method,
        remoteBranchDeleted: false,
      };
    }
    warning = `GitHub merged the pull request, but gh exited with an error afterwards: ${mergeDetail || "unknown error"}`;
  }

  let remoteBranchDeleted = false;
  const lease = args.deleteRemoteBranch !== false && args.prUrl && snapshot?.headRefName
    ? await explicitMergeCleanupLease({ ...args, prUrl: args.prUrl }, snapshot)
    : null;
  if (args.deleteRemoteBranch !== false && snapshot?.headRefName && (!args.prUrl || lease)) {
    const deleteResult = await args.run({
      command: "git",
      commandArgs: ["push", ...(lease ? [lease] : []), "origin", "--delete", snapshot.headRefName],
      cwd: args.cwd,
    });
    const deleteDetail = `${deleteResult.stderr}\n${deleteResult.stdout}`;
    // GitHub may already have auto-deleted the head branch.
    remoteBranchDeleted =
      deleteResult.ok || /remote ref does not exist/i.test(deleteDetail);
    if (!remoteBranchDeleted) {
      warning = [
        warning,
        `Merged, but the remote branch ${snapshot.headRefName} could not be deleted: ${deleteDetail.trim() || "git push --delete failed."}`,
      ]
        .filter(Boolean)
        .join(" ");
    }
  }

  return {
    ok: true,
    code: 0,
    stdout: mergeResult.stdout,
    stderr: "",
    merged: true,
    mergeMethod: args.method,
    remoteBranchDeleted,
    warning,
  };
}

export async function mergeScmPr(args: {
  method?: PrMergeMethod;
  cwd?: string;
  /** Head commit the PR must still point at; guards against merging a newer push. */
  expectedHeadOid?: string | null;
  prUrl?: string;
  deleteRemoteBranch?: boolean;
  runCommand?: ScmCommandRunner;
  beforeMerge?: () => Promise<void>;
}): Promise<DirectPullRequestMergeResult | { ok: false; stderr: string }> {
  if (args.prUrl !== undefined && !isPrActionUrl(args.prUrl)) {
    return { ok: false, stderr: "Invalid pull request URL." };
  }
  const run = args.runCommand ?? runCommandArgs;
  const authResult = await ensureGhAuth({
    cwd: args.cwd,
    runCommand: args.runCommand,
  });
  if (!authResult.ok) {
    return { ok: false, stderr: describeGhAuthFailure(authResult) };
  }
  const { method, remapped } = await resolveScmMergeMethod({
    method: args.method,
    cwd: args.cwd,
    prUrl: args.prUrl,
    runCommand: args.runCommand,
  });
  await args.beforeMerge?.();
  const result = await runDirectPullRequestMerge({
    method,
    cwd: args.cwd,
    expectedHeadOid: args.expectedHeadOid,
    prUrl: args.prUrl,
    deleteRemoteBranch: args.deleteRemoteBranch,
    run,
  });
  if (remapped) {
    const note = `The repository does not allow ${args.method} merges, so ${method} was used instead.`;
    if (result.ok) {
      result.warning = [note, result.warning].filter(Boolean).join(" ");
    } else {
      result.stderr = `${note} ${result.stderr}`.trim();
    }
  }
  return result;
}

export interface UpdatePullRequestBranchResult {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
  /** GitHub accepted the update (false when the branch was already current). */
  remoteUpdated: boolean;
  /** The local worktree fast-forwarded to the updated head. */
  localSynced: boolean;
  warning?: string;
}

export function isPullRequestBranchAlreadyCurrent(detail: string) {
  return /already up.?to.?date|already contains|nothing to update/i.test(detail);
}

/**
 * Update the PR branch on GitHub (merge commit from base, no history rewrite),
 * then fast-forward the local worktree when it is clean. Doing the update
 * server-side is what actually clears GitHub's BEHIND state; a local-only
 * rebase never reaches the PR.
 */
export async function updateScmPrBranch(args: {
  cwd?: string;
  /** Internal stack updates address a child without checking out another worktree. */
  targetPrNumber?: number;
  prUrl?: string;
  runCommand?: ScmCommandRunner;
}): Promise<UpdatePullRequestBranchResult> {
  const run = args.runCommand ?? runCommandArgs;
  const failure = (
    stderr: string,
    partial?: Partial<UpdatePullRequestBranchResult>,
  ): UpdatePullRequestBranchResult => ({
    ok: false,
    code: -1,
    stdout: "",
    stderr,
    remoteUpdated: false,
    localSynced: false,
    ...partial,
  });

  if (args.prUrl !== undefined && !isPrActionUrl(args.prUrl)) {
    return failure("Invalid pull request URL.");
  }
  const authResult = await ensureGhAuth({
    cwd: args.cwd,
    runCommand: args.runCommand,
  });
  if (!authResult.ok) {
    return failure(describeGhAuthFailure(authResult));
  }

  const target = args.prUrl ?? (args.targetPrNumber ? String(args.targetPrNumber) : null);
  const targetArgs = target ? [target] : [];
  const viewResult = await run({
    command: "gh",
    commandArgs: ["pr", "view", ...targetArgs, "--json", args.prUrl
      ? "headRefName,baseRefName,isCrossRepository"
      : "headRefName,baseRefName"],
    cwd: args.cwd,
  });
  invalidateCachedGhAuthOnFailure(viewResult, args.cwd);
  if (!viewResult.ok) {
    return failure(
      viewResult.stderr.trim() ||
        "Could not resolve the pull request for this branch.",
      { code: viewResult.code },
    );
  }
  let headRefName = "";
  let sameRepository = false;
  try {
    const raw = JSON.parse(viewResult.stdout) as Record<string, unknown>;
    headRefName = typeof raw.headRefName === "string" ? raw.headRefName : "";
    sameRepository = raw.isCrossRepository === false;
  } catch {
    return failure("Failed to parse pull request details.");
  }
  if (!headRefName) {
    return failure("The pull request has no head branch.");
  }

  const updateResult = await run({
    command: "gh",
    commandArgs: ["pr", "update-branch", ...targetArgs],
    cwd: args.cwd,
  });
  invalidateCachedGhAuthOnFailure(updateResult, args.cwd);
  const updateDetail = `${updateResult.stderr}\n${updateResult.stdout}`.trim();
  const alreadyCurrent = isPullRequestBranchAlreadyCurrent(updateDetail);
  if (!updateResult.ok && !alreadyCurrent) {
    return failure(updateDetail || "gh pr update-branch failed.", {
      code: updateResult.code,
      stdout: updateResult.stdout,
    });
  }

  if (args.targetPrNumber) {
    const branch = await resolveCurrentScmBranch({ cwd: args.cwd, runCommand: run });
    if (branch !== headRefName) {
      return { ok: true, code: 0, stdout: updateResult.stdout, stderr: "", remoteUpdated: !alreadyCurrent, localSynced: false };
    }
  }

  let remote = "origin";
  let trackingRef = `refs/remotes/origin/${headRefName}`;
  if (args.prUrl) {
    const branch = await resolveCurrentScmBranch({ cwd: args.cwd, runCommand: run });
    const upstream = branch ? await readBranchUpstream({ branch, cwd: args.cwd, run }) : null;
    const repository = upstream && await readRemoteRepository({ remote: upstream.remote, cwd: args.cwd, run });
    const targetRepository = parseGitRemoteRepository(args.prUrl);
    if (!sameRepository || !upstream?.trackingRef?.startsWith("refs/remotes/") ||
        upstream.head !== headRefName || !targetRepository ||
        repository !== `${targetRepository.host}/${targetRepository.owner}/${targetRepository.name}`) {
      return {
        ok: true, code: 0, stdout: updateResult.stdout, stderr: "",
        remoteUpdated: !alreadyCurrent, localSynced: false,
        warning: "The branch was updated on GitHub. Pull manually to sync this worktree.",
      };
    }
    remote = upstream.remote;
    trackingRef = upstream.trackingRef;
  }

  const statusResult = await run({
    command: "git",
    commandArgs: ["status", "--porcelain"],
    cwd: args.cwd,
  });
  let localSynced = false;
  let warning: string | undefined;
  if (!statusResult.ok || statusResult.stdout.trim().length > 0) {
    warning =
      "The branch was updated on GitHub. Commit or stash local changes, then pull to sync this worktree.";
  } else {
    const fetchResult = await run({
      command: "git",
      commandArgs: ["fetch", "--", remote],
      cwd: args.cwd,
    });
    if (!fetchResult.ok) {
      warning =
        "The branch was updated on GitHub, but fetching it locally failed. Pull manually to sync this worktree.";
    } else {
      const ffResult = await run({
        command: "git",
        commandArgs: ["merge", "--ff-only", "--", trackingRef],
        cwd: args.cwd,
      });
      localSynced = ffResult.ok;
      if (!ffResult.ok) {
        warning =
          "The branch was updated on GitHub, but the local branch could not fast-forward. Pull manually to sync this worktree.";
      }
    }
  }

  return {
    ok: true,
    code: 0,
    stdout: updateResult.stdout,
    stderr: "",
    remoteUpdated: !alreadyCurrent,
    localSynced,
    warning,
  };
}

export function buildCreatePullRequestArgs(args: {
  title: string;
  body?: string;
  baseBranch?: string;
  draft?: boolean;
}) {
  const commandArgs = ["pr", "create", "--title", args.title];

  if (args.body !== undefined) {
    commandArgs.push("--body", args.body);
  }

  if (args.baseBranch) {
    commandArgs.push("--base", args.baseBranch);
  }

  if (args.draft) {
    commandArgs.push("--draft");
  }

  return commandArgs;
}

export function buildAutoMergePullRequestArgs(
  method: ConcretePrMergeMethod = "squash",
  options?: { prUrl: string; headOid: string },
) {
  // With --auto, gh does not touch the local checkout; --delete-branch only
  // asks GitHub to remove the remote branch once the queued merge lands.
  return ["pr", "merge", ...(options ? [options.prUrl, "--match-head-commit", options.headOid] : []),
    "--auto", `--${method}`, "--delete-branch"];
}

export function buildMergePullRequestArgs(
  method: ConcretePrMergeMethod = "squash",
  options?: { matchHeadCommit?: string | null; prUrl?: string },
) {
  // No --delete-branch: after merging, gh would try to check out the base
  // branch in this worktree, which fails when the base is checked out in the
  // primary worktree and turns a successful merge into a non-zero exit.
  // Remote deletion is handled separately after the merge is confirmed.
  const commandArgs = ["pr", "merge", ...(options?.prUrl ? [options.prUrl] : []), `--${method}`];
  if (options?.matchHeadCommit) {
    commandArgs.push("--match-head-commit", options.matchHeadCommit);
  }
  return commandArgs;
}

export function classifyAutoMergeFailure(stderr: string) {
  if (/clean status|already mergeable|already (?:been )?merged/i.test(stderr)) {
    return "clean-status" as const;
  }
  if (
    /auto.?merge (?:is )?(?:not allowed|disabled|not enabled|unsupported)|repository.*(?:does not allow|has disabled).*auto.?merge/i.test(
      stderr,
    )
  ) {
    return "unsupported" as const;
  }
  return "other" as const;
}

/** `gh pr create` refuses to duplicate a PR and prints the existing URL. */
export function parseExistingPullRequestUrl(detail: string) {
  if (!/already exists/i.test(detail)) {
    return null;
  }
  return detail.match(/https?:\/\/\S+\/pull\/\d+/)?.[0] ?? null;
}

const REPO_MERGE_SETTINGS_TTL_MS = 10 * 60_000;
const repoMergeSettingsCache = new Map<
  string,
  {
    expiresAt: number;
    settings: {
      squashMergeAllowed: boolean;
      mergeCommitAllowed: boolean;
      rebaseMergeAllowed: boolean;
      autoMergeAllowed: boolean;
    };
  }
>();

export async function fetchRepoMergeSettings(args: {
  cwd?: string;
  prUrl?: string;
  runCommand?: ScmCommandRunner;
}) {
  const run = args.runCommand ?? runCommandArgs;
  const repository = isPrActionUrl(args.prUrl) ? parseGitRemoteRepository(args.prUrl) : null;
  if (args.prUrl !== undefined && !repository) {
    return { ok: false as const, stderr: "Invalid pull request URL." };
  }
  const cacheKey = repository
    ? `${repository.host}/${repository.owner}/${repository.name}`
    : resolveCommandCwd({ cwd: args.cwd });
  const cached = repoMergeSettingsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ok: true as const, ...cached.settings, stderr: "" };
  }

  const authResult = await ensureGhAuth({
    cwd: args.cwd,
    runCommand: args.runCommand,
  });
  if (!authResult.ok) {
    return {
      ok: false as const,
      stderr: describeGhAuthFailure(authResult),
    };
  }

  const result = await run({
    command: "gh",
    commandArgs: repository
      ? ["api", "--hostname", repository.host, `repos/${repository.owner}/${repository.name}`]
      : ["api", "repos/{owner}/{repo}"],
    cwd: args.cwd,
  });
  if (!result.ok) {
    const detail = `${result.stderr}\n${result.stdout}`.trim();
    if (/authentication failed|not logged into|gh auth login/i.test(detail)) {
      invalidateGhAuthCache({ cwd: args.cwd });
    }
    return {
      ok: false as const,
      stderr: detail || "Failed to read repository merge settings.",
    };
  }

  try {
    const raw = JSON.parse(result.stdout) as Record<string, unknown>;
    const settings = {
      squashMergeAllowed: raw.allow_squash_merge === true,
      mergeCommitAllowed: raw.allow_merge_commit === true,
      rebaseMergeAllowed: raw.allow_rebase_merge === true,
      autoMergeAllowed: raw.allow_auto_merge === true,
    };
    repoMergeSettingsCache.set(cacheKey, {
      expiresAt: Date.now() + REPO_MERGE_SETTINGS_TTL_MS,
      settings,
    });
    return { ok: true as const, ...settings, stderr: "" };
  } catch {
    return {
      ok: false as const,
      stderr: "GitHub returned invalid repository merge settings.",
    };
  }
}

const MERGE_METHOD_PREFERENCE = ["squash", "merge", "rebase"] as const;

/**
 * `gh pr merge` refuses to run without an explicit strategy flag when it is not
 * attached to a TTY, so "default" has to be resolved to a concrete strategy
 * before the command is spawned. The repository's allowed merge methods decide
 * which one wins — an explicit choice the repository forbids would only make
 * GitHub reject the merge, so it is remapped too. Falls back to squash when
 * the settings cannot be read.
 */
export function pickAllowedMergeMethod(args: {
  method?: PrMergeMethod;
  settings?: {
    squashMergeAllowed?: boolean;
    mergeCommitAllowed?: boolean;
    rebaseMergeAllowed?: boolean;
  };
}): ConcretePrMergeMethod {
  const allowed: Record<ConcretePrMergeMethod, boolean> = {
    squash: args.settings?.squashMergeAllowed ?? true,
    merge: args.settings?.mergeCommitAllowed ?? true,
    rebase: args.settings?.rebaseMergeAllowed ?? true,
  };
  if (args.method && args.method !== "default" && allowed[args.method]) {
    return args.method;
  }
  return MERGE_METHOD_PREFERENCE.find((method) => allowed[method]) ?? "squash";
}

async function resolveScmMergeMethod(args: {
  method?: PrMergeMethod;
  cwd?: string;
  prUrl?: string;
  runCommand?: ScmCommandRunner;
}): Promise<{ method: ConcretePrMergeMethod; remapped: boolean }> {
  const settings = await fetchRepoMergeSettings({
    cwd: args.cwd,
    prUrl: args.prUrl,
    runCommand: args.runCommand,
  }).catch(() => undefined);
  const method = pickAllowedMergeMethod({
    method: args.method,
    settings: settings?.ok ? settings : undefined,
  });
  return {
    method,
    remapped: Boolean(
      args.method && args.method !== "default" && args.method !== method,
    ),
  };
}

type PrRepository = NonNullable<ReturnType<typeof parseGitRemoteRepository>>;

function prRepositoryName(repo: PrRepository) {
  return `${repo.host}/${repo.owner}/${repo.name}`;
}

/** The implicit endpoint uses GitHub CLI's configured repository for the checkout. */
async function readPrRepository(args: { cwd?: string; run: ScmCommandRunner; repository?: PrRepository }) {
  const explicit = args.repository;
  const endpoint = explicit ? `repos/${explicit.owner}/${explicit.name}` : "repos/{owner}/{repo}";
  const result = await args.run({
    command: "gh",
    commandArgs: ["api", ...(explicit ? ["--hostname", explicit.host] : []), endpoint,
      "--jq", "{url: .html_url, network: (.source.id // .id)}"],
    cwd: args.cwd,
  });
  if (!result.ok || result.stdoutTruncated) return null;
  try {
    const { url, network } = JSON.parse(result.stdout);
    const repo = typeof url === "string" ? parseGitRemoteRepository(url) : null;
    if (!repo || typeof network !== "number" || !Number.isSafeInteger(network) || network <= 0 ||
        (explicit && prRepositoryName(repo) !== prRepositoryName(explicit))) return null;
    return { repo, network };
  } catch {
    return null;
  }
}

async function confirmPublishedPrSource(args: { cwd?: string; run: ScmCommandRunner; source: PrPublishSource }) {
  const [base, urls] = await Promise.all([readPrRepository(args), readOriginPushUrls(args)]);
  if (!base) return { ok: false as const, stderr: "Could not resolve GitHub CLI's default pull request repository." };
  const baseName = prRepositoryName(base.repo);
  const { branch, headOid } = args.source;
  const ref = `refs/heads/${branch}`;
  const candidates = new Map<string, { repo: PrRepository; urls: string[] }>();
  for (const url of urls) {
    const repo = parseGitRemoteRepository(url);
    if (!repo || repo.host !== base.repo.host) continue;
    const name = prRepositoryName(repo);
    const candidate = candidates.get(name);
    if (candidate) candidate.urls.push(url);
    else candidates.set(name, { repo, urls: [url] });
  }
  // Prefer a same-repository head. Other push destinations can be forks or unrelated mirrors.
  const ordered = [...candidates.keys()].sort((left, right) => Number(right === baseName) - Number(left === baseName));
  let canReadSource = false;
  for (const name of ordered) {
    const candidate = candidates.get(name)!;
    const sameRepo = name === baseName;
    const sourceRepo = sameRepo ? base : await readPrRepository({ ...args, repository: candidate.repo });
    if (sourceRepo?.network !== base.network || (!sameRepo && sourceRepo.repo.owner === base.repo.owner)) continue;
    for (const url of candidate.urls) {
      const remote = await args.run({ command: "git", commandArgs: ["ls-remote", "--exit-code", "--refs", "--", url, ref], cwd: args.cwd });
      if (remote.ok && !remote.stdoutTruncated && remote.stdout.trim() === `${headOid}\t${ref}`) {
        return { ok: true as const, repository: baseName, head: sameRepo ? branch : `${sourceRepo.repo.owner}:${branch}` };
      }
      canReadSource ||= !remote.stdoutTruncated && (remote.ok || remote.code === 2);
    }
  }
  return canReadSource
    ? { ok: false as const, sourceChanged: true, stderr: "The published PR branch no longer points to the reviewed commit." }
    : { ok: false as const, stderr: "Could not verify the published branch on an origin push destination in the target repository's fork network." };
}

export async function createScmPullRequest(args: {
  title: string;
  body?: string;
  baseBranch?: string;
  draft?: boolean;
  autoMerge?: boolean;
  mergeMethod?: PrMergeMethod;
  cwd?: string;
  source?: PrPublishSource;
  runCommand?: ScmCommandRunner;
}) {
  const {
    title,
    body,
    baseBranch,
    draft,
    autoMerge,
    mergeMethod = "default",
    cwd,
  } = args;
  const run = args.runCommand ?? runCommandArgs;
  const authResult = await ensureGhAuth({ cwd, runCommand: args.runCommand });
  if (!authResult.ok) {
    return {
      ok: false,
      stderr: describeGhAuthFailure(authResult),
    };
  }

  const commandArgs = buildCreatePullRequestArgs({
    title,
    body: args.source ? body ?? "" : body,
    baseBranch,
    draft,
  });
  if (args.source) {
    const published = await confirmPublishedPrSource({ cwd, run, source: args.source });
    if (!published.ok) return published;
    commandArgs.push("--repo", published.repository, "--head", published.head);
  }

  const result = await run({ command: "gh", commandArgs, cwd });
  invalidateCachedGhAuthOnFailure(result, cwd);

  if (!result.ok) {
    const stderr = `${result.stderr}\n${result.stdout}`.trim();
    if (/spawn gh ENOENT|command not found|not recognized/i.test(stderr)) {
      return {
        ok: false,
        stderr: "GitHub CLI is not installed. Install `gh` first.",
      };
    }
    if (/authentication failed|not logged into|gh auth login/i.test(stderr)) {
      invalidateGhAuthCache({ cwd });
      return {
        ok: false,
        stderr: "GitHub CLI is not authenticated. Run `gh auth login` first.",
      };
    }
    const existingPrUrl = parseExistingPullRequestUrl(stderr);
    if (existingPrUrl) {
      return {
        ok: false,
        stderr: "A pull request for this branch already exists.",
        existingPrUrl,
      };
    }
    return { ok: false, stderr: stderr || "Failed to create pull request." };
  }

  const prUrl = result.stdout.trim().split("\n").pop()?.trim();
  if (!autoMerge) {
    return { ok: true, prUrl, autoMergeEnabled: false, stderr: "" };
  }
  if (args.source && (!prUrl || !isPrActionUrl(prUrl))) {
    return { ok: true, autoMergeEnabled: false, stderr: "The pull request URL could not be confirmed for auto-merge." };
  }
  const autoMergeTarget = args.source && prUrl ? { prUrl, headOid: args.source.headOid } : undefined;

  const { method: resolvedMergeMethod } = await resolveScmMergeMethod({
    method: mergeMethod,
    cwd,
    prUrl: autoMergeTarget?.prUrl,
    runCommand: args.runCommand,
  });
  const autoMergeResult = await run({
    command: "gh",
    commandArgs: buildAutoMergePullRequestArgs(resolvedMergeMethod, autoMergeTarget),
    cwd,
  });
  invalidateCachedGhAuthOnFailure(autoMergeResult, cwd);
  if (!autoMergeResult.ok) {
    let autoMergeStderr =
      `${autoMergeResult.stderr}\n${autoMergeResult.stdout}`.trim();
    const failure = classifyAutoMergeFailure(autoMergeStderr);
    if (failure === "clean-status") {
      // Nothing is pending, so GitHub refuses to *queue* a merge; merge now.
      const mergeResult = await runDirectPullRequestMerge({
        method: resolvedMergeMethod,
        cwd,
        prUrl: autoMergeTarget?.prUrl,
        expectedHeadOid: autoMergeTarget?.headOid,
        run,
      });
      if (mergeResult.ok) {
        return {
          ok: true,
          prUrl,
          autoMergeEnabled: false,
          merged: true,
          stderr: mergeResult.warning ?? "",
        };
      }
      autoMergeStderr = mergeResult.stderr || autoMergeStderr;
    }
    if (failure === "unsupported") {
      return {
        ok: true,
        prUrl,
        autoMergeEnabled: false,
        autoMergeUnsupported: true,
        stderr: "",
      };
    }
    return {
      ok: true,
      prUrl,
      autoMergeEnabled: false,
      stderr: `Pull request created, but auto-merge could not be enabled: ${autoMergeStderr || "gh pr merge failed."}`,
    };
  }

  return { ok: true, prUrl, autoMergeEnabled: true, stderr: "" };
}

/** Argument-only Git entry point for the host-owned workspace lifecycle. */
export function runWorkspaceLifecycleGit(cwd: string, commandArgs: string[], signal?: AbortSignal) {
  return runCommandArgs({ command: "git", commandArgs, cwd, signal });
}

/** Removes only the managed dependency link before Git's non-forced removal. */
export async function removeWorkspaceLifecycleWorktree(repositoryPath: string, workspacePath: string) {
  const dependencyLink = `${workspacePath}/node_modules`;
  let linkTarget: string | null = null;
  try {
    if (await isManagedWorkspaceDependencyLink(repositoryPath, workspacePath)) {
      linkTarget = await fs.readlink(dependencyLink);
      await fs.unlink(dependencyLink);
    }
  } catch { /* Git retains any checkout whose cleanliness is uncertain. */ }
  const result = await runWorkspaceLifecycleGit(repositoryPath, ["worktree", "remove", "--", workspacePath]);
  if (!result.ok && linkTarget !== null) {
    try { await fs.symlink(linkTarget, dependencyLink); } catch { /* Preserve Git's original failure. */ }
  }
  return result;
}
