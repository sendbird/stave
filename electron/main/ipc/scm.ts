import { GitWorktreeCreateArgsSchema } from "../../../src/lib/git-worktree-creation";
import { createGitWorktree } from "../../shared/git-worktree-create";
import { GetPrStackArgsSchema, GetPrStackResultSchema, RetargetPrStackArgsSchema, RetargetPrStackResultSchema } from "../../../src/lib/pull-request-stack";
import { WorkspacePrCheckoutArgsSchema } from "../../../src/lib/workspace-pr-checkout";
import { checkoutWorkspacePr } from "../../host-service/workspace-pr-checkout";
import { ipcMain } from "electron";
import { WorktreeDependenciesArgsSchema } from "../../../src/lib/worktree-dependencies";
import { seedWorktreeDependencies } from "../../host-service/worktree-dependencies";
import { invokeHostService } from "../host-service-client";
import { ScmReviewDiffArgsSchema, ScmReviewFileDiffArgsSchema } from "../../../src/lib/review/review-diff-contract";
import {
  CreatePRArgsSchema,
  FetchPrCheckLogsArgsSchema,
  FetchPrContextIndexArgsSchema,
  GitHubPrActivityArgsSchema,
  GitHubPrManageArgsSchema,
  GetGitHubPrReviewDetailArgsSchema,
  GetPrStatusByUrlArgsSchema,
  ListGitHubPrsArgsSchema,
  ScmCommitDetailsArgsSchema,
  ScmCommitDiffArgsSchema,
  ScmCommitFilesArgsSchema,
  ScmGraphArgsSchema,
  StageFilesArgsSchema,
  SubmitGitHubPrReviewArgsSchema,
  TryAutoFixLintArgsSchema,
} from "./schemas";
import { ScmCommitArgsSchema, ScmStatusArgsSchema } from "./scm-commit-schema";


function invalidGraphResult(stderr: string) {
  return {
    ok: false,
    commits: [],
    head: null,
    headHash: null,
    availableRefs: [],
    workingTree: {
      staged: 0,
      unstaged: 0,
      untracked: 0,
      conflicts: 0,
    },
    workingTreeAvailable: false,
    worktreePathByBranch: {},
    worktreePathsAvailable: false,
    hasMore: false,
    stderr,
  };
}

export function registerScmHandlers() {
  ipcMain.handle("scm:checkout-workspace-pr", (_event, input: unknown) => {
    const parsed = WorkspacePrCheckoutArgsSchema.safeParse(input);
    return parsed.success ? checkoutWorkspacePr(parsed.data) : { ok: false, code: "invalidReference" };
  });
  ipcMain.handle("scm:create-worktree", (_event, input: unknown) =>
    createGitWorktree(GitWorktreeCreateArgsSchema.parse(input)),
  );
  ipcMain.handle("scm:get-pr-stack", async (_event, args: unknown) =>
    GetPrStackResultSchema.parse(await invokeHostService("scm.get-pr-stack", GetPrStackArgsSchema.parse(args))),
  );
  ipcMain.handle("scm:retarget-pr-stack", async (_event, args: unknown) =>
    RetargetPrStackResultSchema.parse(await invokeHostService("scm.retarget-pr-stack", RetargetPrStackArgsSchema.parse(args))),
  );
  ipcMain.handle("scm:seed-worktree-dependencies", (_event, input: unknown) =>
    seedWorktreeDependencies(WorktreeDependenciesArgsSchema.parse(input)),
  );
  ipcMain.handle("scm:status", (_event, args: unknown) =>
    invokeHostService("scm.status", ScmStatusArgsSchema.parse(args)),
  );

  ipcMain.handle("scm:stage-all", (_event, args: { cwd?: string }) =>
    invokeHostService("scm.stage-all", args),
  );

  ipcMain.handle("scm:unstage-all", (_event, args: { cwd?: string }) =>
    invokeHostService("scm.unstage-all", args),
  );

  ipcMain.handle("scm:commit", (_event, args: unknown) => {
    const parsed = ScmCommitArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, code: -1, stdout: "", stderr: "Invalid commit request." };
    }
    return invokeHostService("scm.commit", parsed.data);
  });

  ipcMain.handle("scm:try-auto-fix-lint", (_event, args: unknown) => {
    const parsed = TryAutoFixLintArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        fixAttempted: false,
        stderr: "Invalid lint fix request.",
      };
    }
    return invokeHostService("scm.try-auto-fix-lint", parsed.data);
  });

  ipcMain.handle(
    "scm:stage-file",
    (_event, args: { path: string; oldPath?: string; cwd?: string }) =>
      invokeHostService("scm.stage-file", args),
  );

  ipcMain.handle("scm:stage-files", (_event, args: unknown) => {
    const parsed = StageFilesArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid stage files request." };
    }
    return invokeHostService("scm.stage-files", parsed.data);
  });

  ipcMain.handle(
    "scm:unstage-file",
    (_event, args: { path: string; oldPath?: string; cwd?: string }) =>
      invokeHostService("scm.unstage-file", args),
  );

  ipcMain.handle(
    "scm:discard-file",
    (_event, args: { path: string; oldPath?: string; cwd?: string }) =>
      invokeHostService("scm.discard-file", args),
  );

  ipcMain.handle("scm:diff", (_event, args: { path: string; oldPath?: string; cwd?: string }) =>
    invokeHostService("scm.diff", args),
  );

  ipcMain.handle("scm:graph", (_event, args: unknown) => {
    const parsed = ScmGraphArgsSchema.safeParse(args);
    if (!parsed.success) {
      return invalidGraphResult("Invalid commit graph request.");
    }
    return invokeHostService("scm.graph", parsed.data);
  });

  ipcMain.handle("scm:commit-details", (_event, args: unknown) => {
    const parsed = ScmCommitDetailsArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        details: null,
        stderr: "Invalid commit details request.",
      };
    }
    return invokeHostService("scm.commit-details", parsed.data);
  });

  ipcMain.handle("scm:commit-files", (_event, args: unknown) => {
    const parsed = ScmCommitFilesArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        files: [],
        stderr: "Invalid commit files request.",
      };
    }
    return invokeHostService("scm.commit-files", parsed.data);
  });

  ipcMain.handle("scm:commit-diff", (_event, args: unknown) => {
    const parsed = ScmCommitDiffArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        oldContent: "",
        newContent: "",
        stderr: "Invalid commit diff request.",
      };
    }
    return invokeHostService("scm.commit-diff", parsed.data);
  });

  ipcMain.handle("scm:review-diff", (_event, args: unknown) => {
    const parsed = ScmReviewDiffArgsSchema.safeParse(args);
    if (!parsed.success) return { ok: false, baseSha: null, baseRef: null, headSha: null, files: [], stderr: "Invalid review diff request." };
    return invokeHostService("scm.review-diff", parsed.data);
  });

  ipcMain.handle("scm:review-file-diff", (_event, args: unknown) => {
    const parsed = ScmReviewFileDiffArgsSchema.safeParse(args);
    if (!parsed.success) return { ok: false, oldContent: "", newContent: "", stderr: "Invalid review file diff request." };
    return invokeHostService("scm.review-file-diff", parsed.data);
  });

  ipcMain.handle(
    "scm:history",
    (_event, args: { cwd?: string; limit?: number }) =>
      invokeHostService("scm.history", args),
  );

  ipcMain.handle(
    "scm:list-branches",
    (_event, args: { cwd?: string; refreshRemote?: boolean }) =>
      invokeHostService("scm.list-branches", args),
  );

  ipcMain.handle(
    "scm:fetch-branch",
    (_event, args: { cwd?: string; branch?: string }) =>
      invokeHostService("scm.fetch-branch", args),
  );

  ipcMain.handle(
    "scm:create-branch",
    (_event, args: { name: string; cwd?: string; from?: string }) =>
      invokeHostService("scm.create-branch", args),
  );

  ipcMain.handle(
    "scm:checkout-branch",
    (_event, args: { name: string; cwd?: string }) =>
      invokeHostService("scm.checkout-branch", args),
  );

  ipcMain.handle(
    "scm:checkout-default-branch-detached",
    (_event, args: { cwd?: string }) =>
      invokeHostService("scm.checkout-default-branch-detached", args),
  );

  ipcMain.handle(
    "scm:pull-branch",
    (_event, args: { cwd?: string; branch?: string }) =>
      invokeHostService("scm.pull-branch", args),
  );

  ipcMain.handle(
    "scm:merge-branch",
    (_event, args: { branch: string; cwd?: string }) =>
      invokeHostService("scm.merge-branch", args),
  );

  ipcMain.handle(
    "scm:rebase-branch",
    (_event, args: { branch: string; cwd?: string }) =>
      invokeHostService("scm.rebase-branch", args),
  );

  ipcMain.handle(
    "scm:cherry-pick",
    (_event, args: { commit: string; cwd?: string }) =>
      invokeHostService("scm.cherry-pick", args),
  );

  ipcMain.handle("scm:revert", (_e, a: { commit: string; cwd?: string }) =>
    invokeHostService("scm.revert", a),
  );

  ipcMain.handle(
    "scm:reset",
    (
      _e,
      a: { commit: string; mode: "soft" | "mixed" | "hard"; cwd?: string },
    ) => invokeHostService("scm.reset", a),
  );

  ipcMain.handle(
    "scm:create-tag",
    (
      _e,
      a: { name: string; commit?: string; message?: string; cwd?: string },
    ) => invokeHostService("scm.create-tag", a),
  );

  ipcMain.handle("scm:delete-tag", (_e, a: { name: string; cwd?: string }) =>
    invokeHostService("scm.delete-tag", a),
  );

  ipcMain.handle(
    "scm:rename-branch",
    (_e, a: { from: string; to: string; cwd?: string }) =>
      invokeHostService("scm.rename-branch", a),
  );

  ipcMain.handle(
    "scm:delete-branch",
    (_e, a: { name: string; force?: boolean; cwd?: string }) =>
      invokeHostService("scm.delete-branch", a),
  );

  ipcMain.handle(
    "scm:push",
    (
      _e,
      a: { branch?: string; remote?: string; force?: boolean; cwd?: string },
    ) => invokeHostService("scm.push", a),
  );

  ipcMain.handle("scm:get-pr-status", (_event, args: { cwd?: string }) =>
    invokeHostService("scm.get-pr-status", args),
  );

  ipcMain.handle(
    "scm:get-repo-merge-settings",
    (_event, args: { cwd?: string; prUrl?: string }) =>
      invokeHostService("scm.get-repo-merge-settings", args),
  );

  ipcMain.handle("scm:get-pr-status-for-url", (_event, args: unknown) => {
    const parsed = GetPrStatusByUrlArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, pr: null, stderr: "Invalid PR lookup request." };
    }
    return invokeHostService("scm.get-pr-status-for-url", parsed.data);
  });

  ipcMain.handle("scm:fetch-pr-context-index", (_event, args: unknown) => {
    const parsed = FetchPrContextIndexArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, index: null, stderr: "Invalid PR context request." };
    }
    return invokeHostService("scm.fetch-pr-context-index", parsed.data);
  });

  ipcMain.handle("scm:fetch-pr-check-logs", (_event, args: unknown) => {
    const parsed = FetchPrCheckLogsArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, excerpts: [], stderr: "Invalid check log request." };
    }
    return invokeHostService("scm.fetch-pr-check-logs", parsed.data);
  });

  ipcMain.handle("scm:list-github-prs", (_event, args: unknown) => {
    const parsed = ListGitHubPrsArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        items: [],
        viewerLogin: "",
        stderr: "Invalid pull request inbox request.",
      };
    }
    return invokeHostService("scm.list-github-prs", parsed.data);
  });

  ipcMain.handle("scm:get-github-pr-review-detail", (_event, args: unknown) => {
    const parsed = GetGitHubPrReviewDetailArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        detail: null,
        stderr: "Invalid pull request review request.",
      };
    }
    return invokeHostService("scm.get-github-pr-review-detail", parsed.data);
  });

  ipcMain.handle("scm:github-pr-activity", (_event, args: unknown) => {
    const parsed = GitHubPrActivityArgsSchema.safeParse(args);
    return parsed.success
      ? invokeHostService("scm.github-pr-activity", parsed.data)
      : { ok: false, reason: "failed" };
  });

  ipcMain.handle("scm:pr-manage", (_event, args: unknown) => {
    const parsed = GitHubPrManageArgsSchema.safeParse(args);
    return parsed.success
      ? invokeHostService("scm.pr-manage", parsed.data).then(({ outcome }) => outcome)
      : { ok: false, reason: "invalid-target" };
  });

  ipcMain.handle("scm:submit-github-pr-review", (_event, args: unknown) => {
    const parsed = SubmitGitHubPrReviewArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        stale: false,
        currentHeadOid: "",
        reviewId: null,
        reviewUrl: "",
        stderr: "Invalid pull request review submission.",
      };
    }
    return invokeHostService("scm.submit-github-pr-review", parsed.data);
  });

  ipcMain.handle("scm:set-pr-ready", (_event, args: { cwd?: string; prUrl?: string }) =>
    invokeHostService("scm.set-pr-ready", args),
  );

  ipcMain.handle(
    "scm:merge-pr",
    (
      _event,
      args: {
        method?: "default" | "merge" | "squash" | "rebase";
        expectedHeadOid?: string | null;
        prUrl?: string;
        cwd?: string;
      },
    ) => invokeHostService("scm.merge-pr", args),
  );

  ipcMain.handle("scm:update-pr-branch", (_event, args: { cwd?: string; prUrl?: string }) =>
    invokeHostService("scm.update-pr-branch", args),
  );

  ipcMain.handle("scm:create-pr", (_event, args: unknown) => {
    const parsed = CreatePRArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid create PR request." };
    }
    return invokeHostService("scm.create-pr", parsed.data);
  });
}
