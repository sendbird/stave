import type { WorkspacePrCheckoutArgs, WorkspacePrCheckoutResult } from "@/lib/workspace-pr-checkout";
import type { GitWorktreeCreateArgs, WorktreeCreationFailure } from "@/lib/git-worktree-creation";
import { i18n } from "@/i18n/runtime";
import type { GitHubPrActivityRequest } from "@/lib/github-pr-activity";
import type { ScmReviewDiffArgs, ScmReviewFileDiffArgs } from "@/lib/review/review-diff-contract";
import type {
  CanonicalConversationRequest,
  ProviderId,
  ProviderRuntimeOptions,
} from "@/lib/providers/provider.types";
import type { ConnectedToolId } from "@/lib/providers/connected-tool-status";
import type {
  GitHubPrInboxKind,
  GitHubPrReviewEvent,
} from "@/lib/github-pr-review";
import type {
  CliSessionCreateSessionArgs,
  TerminalCreateSessionArgs,
} from "@/lib/terminal/types";

const DEV_API_BASE = (
  import.meta.env.VITE_STAVE_DEV_API_BASE?.trim() || "http://127.0.0.1:3001"
).replace(/\/+$/, "");

async function postJson<TResponse>(args: {
  path: string;
  body: unknown;
}): Promise<TResponse> {
  try {
    const response = await fetch(`${DEV_API_BASE}${args.path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args.body),
    });
    return (await response.json()) as TResponse;
  } catch (error) {
    throw new Error(
      `dev bridge request failed for ${args.path}: ${String(error)}`,
    );
  }
}

export function installDevApiBridge() {
  if (import.meta.env.MODE === "production") {
    return;
  }
  if (typeof window === "undefined") {
    return;
  }
  if (window.api?.provider?.streamTurn && window.api?.terminal?.runCommand) {
    return;
  }

  const existingApi = window.api ?? {};
  window.api = {
    ...existingApi,
    provider: {
      ...existingApi.provider,
      streamTurn: async (args: {
        turnId?: string;
        providerId: ProviderId;
        prompt: string;
        conversation?: CanonicalConversationRequest;
        taskId?: string;
        workspaceId?: string;
        cwd?: string;
        runtimeOptions?: ProviderRuntimeOptions;
      }) => {
        const result = await postJson<{ events: unknown[] }>({
          path: "/api/provider/turn",
          body: args,
        });
        return result.events;
      },
      abortTurn: (args: { turnId: string }) =>
        postJson({
          path: "/api/provider/abort",
          body: args,
        }),
      respondApproval: (args: {
        turnId: string;
        requestId: string;
        approved: boolean;
      }) =>
        postJson({
          path: "/api/provider/approval",
          body: args,
        }),
      respondUserInput: (args: {
        turnId: string;
        requestId: string;
        answers?: Record<string, string>;
        denied?: boolean;
      }) =>
        postJson({
          path: "/api/provider/user-input",
          body: args,
        }),
      checkAvailability: (args: { providerId: ProviderId }) =>
        postJson({
          path: "/api/provider/check",
          body: args,
        }),
      getConnectedToolStatus: async (args: {
        providerId: ProviderId;
        cwd?: string;
        runtimeOptions?: ProviderRuntimeOptions;
        toolIds?: ConnectedToolId[];
      }) => ({
        ok: false,
        providerId: args.providerId,
        detail:
          i18n.t("app:devBridge.connectedToolPreflightIsUnavailableInTheWebDevBridge"),
        tools: (args.toolIds ?? []).map((toolId) => ({
          id: toolId,
          label: toolId,
          state: "unknown" as const,
          available: true,
          detail:
            i18n.t("app:devBridge.connectedToolPreflightIsUnavailableInTheWebDevBridge"),
        })),
      }),
    },
    terminal: {
      ...existingApi.terminal,
      runCommand: (args: { command: string; commandArgs?: string[]; cwd?: string }) =>
        postJson({
          path: "/api/terminal/run",
          body: args,
        }),
      createSession: (args: TerminalCreateSessionArgs) =>
        postJson({
          path: "/api/terminal/create",
          body: args,
        }),
      createCliSession: (args: CliSessionCreateSessionArgs) =>
        postJson({
          path: "/api/terminal/create-cli",
          body: args,
        }),
      writeSession: (args: { sessionId: string; input: string }) =>
        postJson({
          path: "/api/terminal/write",
          body: args,
        }),
      readSession: (args: { sessionId: string }) =>
        postJson({
          path: "/api/terminal/read",
          body: args,
        }),
      closeSession: (args: { sessionId: string }) =>
        postJson({
          path: "/api/terminal/close",
          body: args,
        }),
      getSessionResumeInfo: async () => ({
        ok: false,
        stderr:
          "CLI native resume metadata is unavailable in the web dev bridge.",
      }),
    },
    sourceControl: {
      ...existingApi.sourceControl,
      checkoutWorkspacePr: (args: WorkspacePrCheckoutArgs) =>
        postJson<WorkspacePrCheckoutResult>({ path: "/api/scm/checkout-workspace-pr", body: args }),
      createWorktree: (args: GitWorktreeCreateArgs) =>
        postJson<WorktreeCreationFailure | null>({ path: "/api/scm/create-worktree", body: args }),
      getStatus: (args: import("./scm-pr-source").ScmStatusArgs) =>
        postJson({ path: "/api/scm/status", body: args }),
      stageAll: (args: { cwd?: string }) =>
        postJson({ path: "/api/scm/stage-all", body: args }),
      unstageAll: (args: { cwd?: string }) =>
        postJson({ path: "/api/scm/unstage-all", body: args }),
      commit: (args: import("./scm-pr-source").ScmCommitArgs) =>
        postJson({ path: "/api/scm/commit", body: args }),
      stageFile: (args: { path: string; oldPath?: string; cwd?: string }) =>
        postJson({ path: "/api/scm/stage-file", body: args }),
      unstageFile: (args: { path: string; oldPath?: string; cwd?: string }) =>
        postJson({ path: "/api/scm/unstage-file", body: args }),
      discardFile: (args: { path: string; oldPath?: string; cwd?: string }) =>
        postJson({ path: "/api/scm/discard-file", body: args }),
      getDiff: (args: { path: string; oldPath?: string; cwd?: string }) =>
        postJson({ path: "/api/scm/diff", body: args }),
      getGraph: (args: {
        cwd?: string;
        limit?: number;
        skip?: number;
        scope?: "current" | "all" | string;
        refs?: string[];
        includeRepositoryState?: boolean;
      }) => postJson({ path: "/api/scm/graph", body: args }),
      getCommitDetails: (args: { hash: string; cwd?: string }) =>
        postJson({ path: "/api/scm/commit-details", body: args }),
      getCommitFiles: (args: { hash: string; cwd?: string }) =>
        postJson({ path: "/api/scm/commit-files", body: args }),
      getCommitDiff: (args: {
        hash: string;
        path: string;
        oldPath?: string;
        cwd?: string;
      }) => postJson({ path: "/api/scm/commit-diff", body: args }),
      getReviewDiff: (args: ScmReviewDiffArgs) =>
        postJson({ path: "/api/scm/review-diff", body: args }),
      getReviewFileDiff: (args: ScmReviewFileDiffArgs) =>
        postJson({ path: "/api/scm/review-file-diff", body: args }),
      getHistory: (args: { cwd?: string; limit?: number }) =>
        postJson({ path: "/api/scm/history", body: args }),
      listBranches: (args: { cwd?: string; refreshRemote?: boolean }) =>
        postJson({ path: "/api/scm/branches", body: args }),
      fetchBranch: (args: { cwd?: string; branch?: string }) =>
        postJson({ path: "/api/scm/fetch", body: args }),
      createBranch: (args: { name: string; cwd?: string; from?: string }) =>
        postJson({ path: "/api/scm/branch-create", body: args }),
      checkoutBranch: (args: { name: string; cwd?: string }) =>
        postJson({ path: "/api/scm/branch-checkout", body: args }),
      checkoutDefaultBranchDetached: (args: { cwd?: string }) =>
        postJson({
          path: "/api/scm/branch-checkout-default-detached",
          body: args,
        }),
      mergeBranch: (args: { branch: string; cwd?: string }) =>
        postJson({ path: "/api/scm/branch-merge", body: args }),
      rebaseBranch: (args: { branch: string; cwd?: string }) =>
        postJson({ path: "/api/scm/branch-rebase", body: args }),
      cherryPick: (args: { commit: string; cwd?: string }) =>
        postJson({ path: "/api/scm/cherry-pick", body: args }),
      pullBranch: (args: { cwd?: string; branch?: string }) =>
        postJson({ path: "/api/scm/pull", body: args }),
      revert: (args: { commit: string; cwd?: string }) =>
        postJson({ path: "/api/scm/revert", body: args }),
      reset: (args: {
        commit: string;
        mode: "soft" | "mixed" | "hard";
        cwd?: string;
      }) => postJson({ path: "/api/scm/reset", body: args }),
      createTag: (args: {
        name: string;
        commit?: string;
        message?: string;
        cwd?: string;
      }) => postJson({ path: "/api/scm/tag-create", body: args }),
      deleteTag: (args: { name: string; cwd?: string }) =>
        postJson({ path: "/api/scm/tag-delete", body: args }),
      renameBranch: (args: { from: string; to: string; cwd?: string }) =>
        postJson({ path: "/api/scm/branch-rename", body: args }),
      deleteBranch: (args: { name: string; force?: boolean; cwd?: string }) =>
        postJson({ path: "/api/scm/branch-delete", body: args }),
      push: (args: {
        branch?: string;
        remote?: string;
        force?: boolean;
        cwd?: string;
      }) => postJson({ path: "/api/scm/push", body: args }),
      listGitHubPrs: (args: {
        kind: GitHubPrInboxKind;
        limit?: number;
        cwd?: string;
      }) => postJson({ path: "/api/scm/github-prs", body: args }),
      getGitHubPrReviewDetail: (args: { prUrl: string; cwd?: string }) =>
        postJson({ path: "/api/scm/github-pr-review-detail", body: args }),
      gitHubPrActivity: ((args) =>
        postJson({ path: "/api/scm/github-pr-activity", body: args })) satisfies GitHubPrActivityRequest,
      submitGitHubPrReview: (args: {
        prUrl: string;
        expectedHeadOid: string;
        event: GitHubPrReviewEvent;
        body?: string;
        cwd?: string;
      }) => postJson({ path: "/api/scm/github-pr-review", body: args }),
    },
  };
}
