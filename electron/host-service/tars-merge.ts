import { tarsMergePublication, type TarsMergeMode, type TarsMergeReason, type TarsMergeablePublication } from "../../src/lib/tars/merge";
import { isTarsPublicationUnfinished } from "../../src/lib/tars/publication";
import { isTarsObservingUserRun } from "../../src/lib/tars/ownership";
import { isTarsPrWatchMerged } from "../../src/lib/tars/pr-checks";
import type { TarsResponsibility } from "../../src/lib/tars/types";
import type { GitHubPrPayload } from "../../src/lib/pr-status";
import { isTarsStorageBusy, type TarsConversationStore } from "../persistence/tars-conversation-store";
import type { TarsStore } from "../persistence/tars-store";
import { runGitHubPrManage } from "./github-pr-manage-runtime";
import {
  classifyAutoMergeFailure, fetchGitHubPrStatus, fetchRepoMergeSettings, mergeScmPr, pickAllowedMergeMethod, setScmPrReady, type ScmCommandRunner,
} from "./scm-runtime";
import type { TarsPublishPorts } from "./tars-publish";

/**
 * The host's one merge path for Tars. A `merge` action that applies at once
 * and a merge card the user confirmed both arrive here and are admitted
 * against the saved responsibility and the pull request as GitHub reports it
 * now; nothing the model says about eligibility is trusted. It merges only the
 * pull request Tars published, only at the commit it published, through the
 * same SCM functions as the user's own Merge and Auto-merge buttons. It never
 * passes an admin override, never force-pushes and never deletes a branch.
 *
 * The work's state is not changed here: the pull request watch records the
 * merge when GitHub shows it and completes a merge goal then.
 */

export interface TarsMergeRequest {
  responsibilityId: string;
  expectedRevision: number;
  mode: TarsMergeMode;
  /** When the user's (or the follow-up's) message was created: what was published before it is what was asked about. */
  requestedAt: string;
}

/** `commit` is the published commit the pull request was merged, or queued to merge, at. */
export type TarsMergeOutcome = { responsibilityId: string; outcome: "merged" | "autoMergeEnabled"; commit: string };

export interface TarsMergePorts {
  responsibilities: Pick<TarsStore, "get" | "patch">;
  conversations: Pick<TarsConversationStore, "hasOpenDelivery">;
  /** Null when the execution workspace is gone; the repository checkout is used then, since every command names the pull request by URL. */
  resolveWorkspace: TarsPublishPorts["resolveWorkspace"];
  run: TarsPublishPorts["run"];
  now?: () => string;
  /** Waits before re-reading a pull request GitHub is still computing mergeability for. */
  wait?: (ms: number) => Promise<void>;
  onError?: (error: unknown) => void;
}

export class TarsMergeRejection extends Error {
  constructor(readonly reason: TarsMergeReason, message: string) { super(message); this.name = "TarsMergeRejection"; }
}

const refuse = (reason: TarsMergeReason, message: string): never => { throw new TarsMergeRejection(reason, message.slice(0, 2_000)); };

/** GitHub computes mergeability asynchronously, most visibly right after a draft is marked ready. */
const MERGEABILITY_REFRESH_MS = 3_000;

/**
 * What the saved responsibility alone decides, when the merge is proposed and
 * again when it runs: Tars owns the work, its result ended, nothing is under
 * way on it, its pull request is the one Tars published for the current
 * result, and that publication is the one the request was made about.
 *
 * The pull request watch saves its checks on the work every few minutes, each
 * time moving the work's revision without changing the work. A moved revision
 * is therefore refused as stale only when the publication itself was written
 * after the request: until then the published commit is the one that was asked
 * about, and the live read below pins the pull request to it.
 */
export function admitTarsMerge(row: TarsResponsibility | null, request: Pick<TarsMergeRequest, "expectedRevision" | "requestedAt">,
  conversations?: Pick<TarsConversationStore, "hasOpenDelivery">): { row: TarsResponsibility; publication: TarsMergeablePublication } {
  if (!row) return refuse("notOwned", "The responsibility is not owned by the personal representative.");
  if (isTarsObservingUserRun(row)) refuse("notOwned", "This is your own run in the work's task; Tars does not merge its pull request. Merge it yourself if you want it.");
  if (row.state !== "completed" && row.state !== "resultReady") refuse("notCompleted", "Only work with an ended result and an open pull request can be merged.");
  if (row.executionPending || conversations?.hasOpenDelivery(row.id)) refuse("inProgress", "Follow-up work is queued or starting on this work. Wait for its result before merging.");
  if (isTarsPublicationUnfinished(row.publication)) refuse("inProgress", "Publication is in progress. Wait for its recorded outcome before merging.");
  const publication = tarsMergePublication(row);
  if (!publication) return refuse("noPullRequest", "Tars has not opened a pull request for this work. Publish it first.");
  if (isTarsPrWatchMerged(publication.watch?.stopped)) refuse("alreadyMerged", `Pull request #${publication.number} is already merged.`);
  if (publication.watch?.stopped === "closed") refuse("pullRequestClosed", `Pull request #${publication.number} was closed without merging.`);
  if (publication.agentRunId && row.agentRunId && publication.agentRunId !== row.agentRunId)
    refuse("resultNotPublished", `Pull request #${publication.number} holds an earlier result of this work. Publish the current result before merging.`);
  if (row.revision !== request.expectedRevision && !(Date.parse(publication.updatedAt) <= Date.parse(request.requestedAt)))
    refuse("stale", "The work's published result changed after this merge was asked for. Ask again to merge the current pull request.");
  return { row, publication };
}

/** For the proposal path: why a model's merge proposal cannot apply or wait for confirmation, or null. */
export function tarsMergeProposalRefusal(row: TarsResponsibility | null, request: Pick<TarsMergeRequest, "expectedRevision" | "requestedAt">,
  conversations?: Pick<TarsConversationStore, "hasOpenDelivery">): { reason: TarsMergeReason; error: string } | null {
  try { admitTarsMerge(row, request, conversations); return null; }
  catch (error) {
    return error instanceof TarsMergeRejection ? { reason: error.reason, error: error.message } : { reason: "unknown", error: "The merge could not be admitted." };
  }
}

/**
 * Whether GitHub would merge the pull request now without bypassing anything:
 * no conflict, no unmet branch protection, and no check that failed or still runs.
 */
function mergeableNowRefusal(pr: GitHubPrPayload): { reason: TarsMergeReason; error: string } | null {
  if (pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY")
    return { reason: "notMergeable", error: "The pull request has merge conflicts with its base branch." };
  if (pr.checksRollup === "FAILURE") {
    const names = pr.checks?.failedNames?.length ? `: ${pr.checks.failedNames.join(", ")}` : "";
    return { reason: "checksNotPassed", error: `A check failed on the pull request${names}. Tars does not merge past a failing check.` };
  }
  if (pr.checksRollup === "PENDING")
    return { reason: "checksNotPassed", error: "Checks are still running on the pull request. Turn on auto-merge to merge when they pass." };
  if (pr.isDraft || pr.mergeable !== "MERGEABLE" || !["CLEAN", "HAS_HOOKS", "UNSTABLE"].includes(pr.mergeStateStatus))
    return { reason: "notMergeable", error: `GitHub does not report the pull request mergeable yet (${pr.mergeStateStatus.toLowerCase()}): a required review, a branch rule or an out-of-date branch may hold it.` };
  return null;
}

function ghUnavailable(detail: string) {
  return /ENOENT|command not found|not recognized|not logged in|not authenticated|gh auth login|authentication/i.test(detail);
}

export function createTarsMerger(ports: TarsMergePorts) {
  const now = ports.now ?? (() => new Date().toISOString());
  const wait = ports.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // One merge per responsibility at a time; the same request joins the one that runs.
  const inflight = new Map<string, { key: string; promise: Promise<TarsMergeOutcome> }>();

  async function execute(request: TarsMergeRequest): Promise<TarsMergeOutcome> {
    const admit = () => admitTarsMerge(ports.responsibilities.get(request.responsibilityId), request, ports.conversations);
    const { row, publication } = admit();
    const workspace = row.executionWorkspaceId ? await ports.resolveWorkspace(row) : null;
    const cwd = workspace?.path ?? row.repositoryPath;
    // The SCM functions run their own commands; they are given Tars's runner so prompts stay disabled and tests reach no network.
    const runCommand: ScmCommandRunner = async (args) => {
      const result = await ports.run(args.command as "git" | "gh", args.commandArgs ?? [], args.cwd ?? cwd);
      return { ...result, code: result.code ?? -1 };
    };
    const prUrl = publication.url;
    const read = async (): Promise<GitHubPrPayload> => {
      const status = await fetchGitHubPrStatus({ cwd, target: prUrl, runCommand });
      if (!status.ok) return refuse("ghUnavailable", status.stderr.trim() || "The pull request could not be read from GitHub.");
      if (!status.pr) return refuse("noPullRequest", `Pull request #${publication.number} was not found on GitHub.`);
      return status.pr;
    };
    /** The same rule the publish path pins a pull request with: open, from the work's branch to its base, at the published commit. */
    const pinned = (pr: GitHubPrPayload) => {
      if (pr.state === "MERGED" || pr.mergedAt) refuse("alreadyMerged", `Pull request #${publication.number} is already merged.`);
      if (pr.state !== "OPEN") refuse("pullRequestClosed", `Pull request #${publication.number} was closed without merging.`);
      if (pr.headRefName !== publication.branch || pr.baseRefName !== publication.base || pr.headRefOid?.toLowerCase() !== publication.commit.toLowerCase())
        refuse("headMoved", `Pull request #${publication.number} no longer points at the commit Tars verified and published (${publication.commit.slice(0, 12)}). ` +
          "Publish and verify the current work before merging.");
      return pr;
    };
    if (pinned(await read()).isDraft) {
      const ready = await setScmPrReady({ cwd, prUrl, runCommand });
      if (!ready.ok) refuse(ghUnavailable(ready.stderr) ? "ghUnavailable" : "mergeFailed",
        `The draft pull request could not be marked ready for review: ${ready.stderr.trim() || "gh pr ready failed."}`);
      if (request.mode === "autoMerge") pinned(await read());
    }
    const beforeMerge = async () => {
      let pr = pinned(await read());
      // Mergeability right after a push or a ready mark reads UNKNOWN for a moment: read once more before refusing.
      if (pr.mergeable === "UNKNOWN" || pr.mergeStateStatus === "UNKNOWN" || pr.mergeStateStatus === "DRAFT") {
        await wait(MERGEABILITY_REFRESH_MS);
        pr = pinned(await read());
      }
      const blocked = mergeableNowRefusal(pr);
      if (blocked) refuse(blocked.reason, blocked.error);
      // The work must still be what was admitted before the one command that cannot be undone.
      admit();
    };
    const mergeNow = async (): Promise<TarsMergeOutcome> => {
      // No remote branch deletion: Tars removes nothing. No admin flag exists on this path.
      const merged = await mergeScmPr({ cwd, prUrl, expectedHeadOid: publication.commit, deleteRemoteBranch: false, runCommand, beforeMerge });
      if (!merged.ok) refuse(ghUnavailable(merged.stderr) ? "ghUnavailable" : "mergeFailed", merged.stderr.trim() || "GitHub refused the merge.");
      return { responsibilityId: row.id, outcome: "merged", commit: publication.commit };
    };
    if (request.mode === "merge") return mergeNow();
    const settings = await fetchRepoMergeSettings({ cwd, prUrl, runCommand }).catch(() => undefined);
    if (settings?.ok && !settings.autoMergeAllowed) refuse("autoMergeUnavailable", "This repository does not allow auto-merge. Ask to merge the pull request instead.");
    admit();
    const queued = await runGitHubPrManage({ action: "auto-merge", prUrl, cwd, enabled: true,
      method: pickAllowedMergeMethod({ settings: settings?.ok ? settings : undefined }), expectedHeadOid: publication.commit }, runCommand);
    if (queued.ok) return { responsibilityId: row.id, outcome: "autoMergeEnabled", commit: publication.commit };
    if (queued.reason === "missing-gh" || queued.reason === "unauthenticated") refuse("ghUnavailable", "The GitHub CLI is missing or not signed in.");
    const detail = queued.detail ?? "";
    const failure = classifyAutoMergeFailure(detail);
    // The queue refused because the PR was clean. Re-read it before attempting an immediate merge.
    if (failure === "clean-status") return mergeNow();
    if (failure === "unsupported") refuse("autoMergeUnavailable", "This repository does not allow auto-merge. Ask to merge the pull request instead.");
    return refuse("mergeFailed", `Auto-merge could not be turned on: ${detail || "gh pr merge --auto failed."}`);
  }

  /**
   * The watch may have expired or lost access hours ago; a merge Tars just
   * made or queued is read again from now, so the observed merge is recorded
   * (and a merge goal completed) by the watch, not by this path.
   */
  function rearmWatch(responsibilityId: string, commit: string) {
    try {
      const current = ports.responsibilities.get(responsibilityId);
      const publication = tarsMergePublication(current);
      if (!current || !publication || publication.commit !== commit || publication.watch?.stopped === "closed" || isTarsPrWatchMerged(publication.watch?.stopped)) return;
      const at = now();
      ports.responsibilities.patch(current.id, current.revision, { publication: { ...publication,
        watch: { fixRounds: 0, ...publication.watch, startedAt: at, nextAt: at, polls: 0, stopped: null } } }, at);
    } catch (error) { ports.onError?.(error); }
  }

  return {
    /** Why this merge cannot apply or wait for confirmation now, from the saved work alone; null when it can. */
    refusal: (request: Pick<TarsMergeRequest, "responsibilityId" | "expectedRevision" | "requestedAt">) =>
      tarsMergeProposalRefusal(ports.responsibilities.get(request.responsibilityId), request, ports.conversations),
    /** Merges or queues the merge once. Throws `TarsMergeRejection` with the reason when it is refused or GitHub fails it; nothing about the work changes then. */
    async merge(request: TarsMergeRequest): Promise<TarsMergeOutcome> {
      const key = `${request.mode}:${request.expectedRevision}:${request.requestedAt}`;
      const running = inflight.get(request.responsibilityId);
      if (running) return running.key === key ? running.promise : refuse("inProgress", "Another merge of this work is running.");
      const promise = execute(request).then((outcome) => {
        rearmWatch(outcome.responsibilityId, outcome.commit);
        return outcome;
      }, (error) => {
        if (isTarsStorageBusy(error) || error instanceof TarsMergeRejection) throw error;
        throw new TarsMergeRejection("unknown", (error instanceof Error ? error.message : "The merge failed.").slice(0, 2_000) || "The merge failed.");
      }).finally(() => inflight.delete(request.responsibilityId));
      inflight.set(request.responsibilityId, { key, promise });
      return promise;
    },
  };
}

export type TarsMerger = ReturnType<typeof createTarsMerger>;
