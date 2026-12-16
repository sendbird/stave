import { z } from "zod";
import { readTarsPrFeedback } from "./tars-pr-feedback";
import { isTarsPrWatchMerged, parseTarsPrChecks, tarsPrWatchEpisode, TarsPrReviewInputSchema } from "../../src/lib/tars/pr-checks";
import { parseTarsDecisionId } from "../../src/lib/tars/decisions";
import { tarsArchivesMergedWorkspaces, tarsAwaitsMergeForArchive, tarsMergeArchivePending, tarsMergeArchivesCompletedWork } from "../../src/lib/tars/merge-archive";
import { tarsPublicationSettledByMerge, tarsResultStanding, type TarsObservedPullRequest, type TarsPublication } from "../../src/lib/tars/publication";
import type { TarsResponsibility } from "../../src/lib/tars/types";
import type { TarsConversationStore } from "../persistence/tars-conversation-store";
import type { TarsStore } from "../persistence/tars-store";
import type { TarsPublishPorts } from "./tars-publish";

// One minute catches ordinary CI quickly; backoff limits API traffic for longer jobs.
export const TARS_PR_POLL_MS = [60_000, 120_000, 240_000, 300_000] as const;
// Three hours bounds checks and feedback reads, including across restarts; another head does not reset it.
export const TARS_PR_WATCH_MS = 3 * 60 * 60_000;
// After the window, only merge completion or a pending archive can warrant a slow read.
export const TARS_PR_EXPIRED_RECHECK_MS = [30 * 60_000, 60 * 60_000, 2 * 60 * 60_000, 4 * 60 * 60_000] as const;
const MERGED_FIELDS = "state,number,url,headRefName,headRefOid,baseRefName,isCrossRepository";

const FIELDS = `${MERGED_FIELDS},isDraft,statusCheckRollup`;
const PrIdentitySchema = z.object({
  state: z.enum(["OPEN", "CLOSED", "MERGED"]), number: z.number().int(), url: z.string(), isCrossRepository: z.boolean(),
  headRefName: z.string(), headRefOid: z.string().regex(/^[0-9a-f]{7,64}$/), baseRefName: z.string(),
});

/** The merged pull requests of one head branch, as `gh pr list --json` prints them; anything else reads as none. */
function parseMergedPullRequests(stdout: string): TarsObservedPullRequest[] {
  let rows: unknown;
  try { rows = JSON.parse(stdout); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  return rows.filter((row): row is TarsObservedPullRequest => typeof row === "object" && row !== null
    && typeof (row as TarsObservedPullRequest).state === "string" && typeof (row as TarsObservedPullRequest).number === "number"
    && typeof (row as TarsObservedPullRequest).url === "string" && typeof (row as TarsObservedPullRequest).headRefName === "string"
    && typeof (row as TarsObservedPullRequest).headRefOid === "string");
}
class TerminalWatchError extends Error {}

// GitHub can retarget a stacked PR when its parent merges. The published head
// and PR identity bind the result, not the mutable destination branch.
function mergedStop(publication: TarsPublication, live: z.infer<typeof PrIdentitySchema>) {
  return !live.isCrossRepository && live.headRefName === publication.branch && live.headRefOid === publication.commit
    ? "merged" : "mergedDifferentHead";
}

type Ports = Pick<TarsPublishPorts, "run" | "resolveWorkspace" | "now" | "onError"> & {
  responsibilities: Pick<TarsStore, "get" | "patch" | "snapshot">;
  conversations: Pick<TarsConversationStore, "getAnswer" | "get" | "getReceipt" | "getSettings">;
};

/** Only read commands are reachable from the timer. Ready is a separate, saved-answer path. */
export function createTarsPrWatcher(ports: Ports) {
  const now = ports.now ?? (() => new Date().toISOString());
  let timer: ReturnType<typeof setInterval> | null = null;
  let running: Promise<void> | null = null;
  let stopped = false;
  const confirming = new Map<string, Promise<void>>();
  // When each failed publication is next read for a merge; in memory, so every host start reads once.
  const mergeReads = new Map<string, { key: string; nextAt: number; polls: number }>();
  /**
   * A failed publication is not watched, so a pull request opened another way
   * for the same commit could merge without Stave ever recording it: the work
   * kept waiting on a publish that could only fail again. This reads the
   * branch's merged pull requests on the watch's backoff, for the watch's
   * window after the failure and once per host start after it, and records a
   * merge of the published commit (`tarsPublicationSettledByMerge`).
   */
  async function settleMerged(row: TarsResponsibility, publication: TarsPublication) {
    const at = Date.parse(now());
    const key = `${publication.commit}:${publication.updatedAt}`;
    const known = mergeReads.get(row.id);
    const state = known?.key === key ? known : { key, nextAt: 0, polls: 0 };
    if (state.nextAt > at) return;
    if (state.polls > 0 && at - Date.parse(publication.updatedAt) >= TARS_PR_WATCH_MS) return;
    mergeReads.set(row.id, { key, polls: state.polls + 1, nextAt: at + TARS_PR_POLL_MS[Math.min(state.polls, TARS_PR_POLL_MS.length - 1)]! });
    const workspace = await ports.resolveWorkspace(row);
    if (!workspace) return;
    const listed = await ports.run("gh", ["pr", "list", `--head=${publication.branch}`, "--state=merged", `--json=${MERGED_FIELDS}`], workspace.path);
    if (!listed.ok) return;
    for (const pr of parseMergedPullRequests(listed.stdout)) {
      const patch = tarsPublicationSettledByMerge(row, pr, now());
      if (!patch) continue;
      const current = ports.responsibilities.get(row.id);
      // A retry or a continuation that raced this read wins.
      if (current && current.revision === row.revision) ports.responsibilities.patch(row.id, current.revision, patch, now());
      mergeReads.delete(row.id);
      return;
    }
  }
  // When each expired watch is next read for a merge; in memory, so every host start reads once.
  const expiredReads = new Map<string, { key: string; nextAt: number; polls: number }>();
  const expiredKey = (publication: TarsPublication, startedAt: string) => `${publication.commit}:${startedAt}`;
  /**
   * An expired watch stops reading checks and review feedback, but a result
   * waiting on a merge or a workspace awaiting archive would never learn
   * that the pull request merged. This reads the pull request once per host
   * start and then on `TARS_PR_EXPIRED_RECHECK_MS`, and records only two
   * outcomes: merged (only the published head completes a merge goal), or
   * closed without a merge. An access failure allows four slow recovery
   * probes, even across restarts. No probe starts a checks or review follow-up.
   */
  async function settleExpired(row: TarsResponsibility, publication: TarsPublication, watch: NonNullable<TarsPublication["watch"]>) {
    const at = Date.parse(now());
    const failures = watch.mergeReadFailures ?? 0;
    const recovering = watch.stopped === "unavailable";
    if (recovering && (failures >= TARS_PR_EXPIRED_RECHECK_MS.length || at < Math.max(
      Date.parse(watch.nextAt), Date.parse(watch.noticeAt ?? watch.startedAt) + TARS_PR_EXPIRED_RECHECK_MS[0]))) return;
    const key = expiredKey(publication, watch.startedAt);
    const known = expiredReads.get(row.id);
    const state = known?.key === key ? known : { key, nextAt: 0, polls: 0 };
    if (!recovering && state.nextAt > at) return;
    const polls = recovering ? failures + 1 : state.polls;
    const nextAt = at + TARS_PR_EXPIRED_RECHECK_MS[Math.min(polls, TARS_PR_EXPIRED_RECHECK_MS.length - 1)]!;
    expiredReads.set(row.id, { key, polls: polls + 1, nextAt });
    let live: z.infer<typeof PrIdentitySchema>;
    try {
      live = (await readFields(row, MERGED_FIELDS)).identity;
    } catch (error) {
      if (recovering || error instanceof TerminalWatchError) {
        save(row, { ...publication, watch: { ...watch, stopped: "unavailable", mergeReadFailures: failures + 1, nextAt: new Date(nextAt).toISOString() } });
      }
      return;
    }
    if (live.state === "OPEN") {
      // Access recovered. Continue merge-only reads without rearming checks or creating a second notice.
      if (recovering) save(row, { ...publication, watch: { ...watch, stopped: "expired", mergeReadFailures: 0 } });
      return;
    }
    if (live.state === "MERGED") {
      save(row, { ...publication, checks: { state: "unavailable", failing: [], checkedAt: now(), headSha: live.headRefOid },
        watch: { ...watch, stopped: mergedStop(publication, live) } });
    } else save(row, { ...publication, watch: { ...watch, stopped: "closed" } });
    expiredReads.delete(row.id);
  }
  async function readFields(row: TarsResponsibility, fields: string) {
    const workspace = await ports.resolveWorkspace(row);
    if (!workspace || !row.publication?.number) throw new Error("The published workspace is unavailable.");
    const result = await ports.run("gh", ["pr", "view", String(row.publication.number), "--json", fields], workspace.path);
    if (!result.ok) {
      if (/rate limit|secondary rate|temporarily unavailable/i.test(`${result.stderr} ${result.stdout}`)) throw new Error("GitHub reads are temporarily limited.");
      if (/ENOENT|command not found|not logged in|gh auth login|authentication|HTTP 40[134]|could not resolve to a PullRequest/i.test(`${result.stderr} ${result.stdout}`))
        throw new TerminalWatchError("GitHub CLI or pull request access needs attention.");
      throw new Error("GitHub checks are temporarily unavailable.");
    }
    const data: unknown = JSON.parse(result.stdout);
    const identity = PrIdentitySchema.parse(data);
    // A workspace's remote can change while Stave is closed. A PR number alone is not its identity.
    if (identity.url !== row.publication.url || identity.number !== row.publication.number) throw new TerminalWatchError("The published pull request changed.");
    return { data, identity, cwd: workspace.path };
  }
  async function read(row: TarsResponsibility) {
    const { data, identity, cwd } = await readFields(row, FIELDS);
    return { ...parseTarsPrChecks(data, now()), identity, cwd };
  }
  function save(row: TarsResponsibility, publication: TarsPublication) {
    const current = ports.responsibilities.get(row.id);
    // A publish or continuation that raced this read wins; never overwrite it with an old response.
    if (!current || current.revision !== row.revision) return;
    // A merge goal ends with the observed merge of the published commit; that completion also asks for the workspace's archive (`merge-archive.ts`).
    const completes = publication.watch?.stopped === "merged" && row.completionGoal === "merge" && row.state === "resultReady"
      && !row.executionPending && tarsResultStanding(row) !== null && publication.agentRunId === row.agentRunId;
    // Work whose goal was the pull request completed when it opened; the merge of that commit asks for the same archive.
    const archives = completes || tarsMergeArchivesCompletedWork(row, publication);
    ports.responsibilities.patch(row.id, current.revision, { publication, ...(completes ? { state: "completed" as const } : {}),
      ...(archives && publication.commit ? { mergeArchive: tarsMergeArchivePending(publication.commit, now()) } : {}) }, now());
  }
  async function poll() {
    let archiveEnabled: boolean | undefined;
    const rows = ports.responsibilities.snapshot().responsibilities;
    const fileInputs = new Set(rows.filter(row => row.state === "queued")
      .flatMap(row => row.prerequisites?.filter(edge => edge.needsFiles).map(edge => edge.workId) ?? []));
    for (const row of rows) {
      if (stopped) break;
      const publication = row.publication;
      if (publication?.state === "failed" && publication.commit) {
        // Cancelled work can no longer publish, so its failed record holds nothing back.
        if (row.state === "cancelled") continue;
        try { await settleMerged(row, publication); } catch (error) { ports.onError?.(error); }
        continue;
      }
      if (publication?.state !== "opened" || !publication.number || !publication.commit) continue;
      const at = now();
      const watch = publication.watch ?? { startedAt: at, nextAt: at, polls: 0, stopped: null, fixRounds: 0 };
      if (watch.stopped) {
        if (["expired", "unavailable"].includes(watch.stopped) && !watch.noticeAt)
          save(row, { ...publication, checks: { state: "unavailable", failing: [], checkedAt: at, headSha: publication.commit }, watch: { ...watch, noticeAt: at } });
        else if ((watch.stopped === "expired" || watch.stopped === "unavailable") && !row.executionPending) {
          const awaitsArchive = row.executionWorkspaceId && row.executionWorkspaceId !== row.workspaceId && tarsAwaitsMergeForArchive(row)
            && (archiveEnabled ??= tarsArchivesMergedWorkspaces(ports.conversations.getSettings()));
          if (row.state === "resultReady" || awaitsArchive || fileInputs.has(row.id)) await settleExpired(row, publication, watch);
        }
        continue;
      }
      if (Date.parse(watch.nextAt) > Date.parse(at)) continue;
      if (Date.parse(at) - Date.parse(watch.startedAt) >= TARS_PR_WATCH_MS) {
        save(row, { ...publication, checks: { state: "unavailable", failing: [], checkedAt: at, headSha: publication.commit }, watch: { ...watch, stopped: "expired", noticeAt: at } });
        // It was read moments ago in this process: the first merge read waits one slow interval.
        expiredReads.set(row.id, { key: expiredKey(publication, watch.startedAt), polls: 1, nextAt: Date.parse(at) + TARS_PR_EXPIRED_RECHECK_MS[0] });
        continue;
      }
      try {
        const live = await read(row);
        const feedback = (row.state === "completed" || row.state === "resultReady") && !row.executionPending
          && row.agentRunId === publication.agentRunId && !live.closed && live.branch === publication.branch && live.checks.headSha === publication.commit
          ? await readTarsPrFeedback(publication, live.cwd, ports.run) : undefined;
        const delay = TARS_PR_POLL_MS[Math.min(watch.polls, TARS_PR_POLL_MS.length - 1)]!;
        save(row, { ...publication, checks: { ...live.checks, isDraft: live.draft }, watch: { ...watch, ...(feedback ? { feedback } : {}), polls: watch.polls + 1,
          nextAt: new Date(Date.parse(at) + delay).toISOString(),
          stopped: live.merged ? mergedStop(publication, live.identity) : live.closed || live.branch !== publication.branch ? "closed" : null } });
      } catch (error) {
        const terminal = error instanceof TerminalWatchError;
        const delay = TARS_PR_POLL_MS[Math.min(watch.polls, TARS_PR_POLL_MS.length - 1)]!;
        save(row, { ...publication, checks: { state: "unavailable", failing: [], checkedAt: at, headSha: publication.commit },
          watch: { ...watch, polls: watch.polls + 1, nextAt: new Date(Date.parse(at) + delay).toISOString(), stopped: terminal ? "unavailable" : null, ...(terminal ? { noticeAt: at } : {}) } });
      }
    }
  }
  function tick(): Promise<void> {
    if (!running) running = poll().catch((error) => ports.onError?.(error)).finally(() => { running = null; });
    return running;
  }
  async function confirm(raw: unknown) {
    const { decisionId } = TarsPrReviewInputSchema.parse(raw);
    const answer = ports.conversations.getAnswer(decisionId);
    const ref = parseTarsDecisionId(decisionId);
    if (!answer || answer.status !== "pending" || answer.source === "tars" || answer.source === "words"
      || answer.effect.kind !== "prReview" || ref?.kind !== "ask") throw new Error("An explicit saved review decision is required.");
    const message = ports.conversations.get(ref.messageId);
    const action = ports.conversations.getReceipt(ref.messageId, ref.actionIndex)?.action;
    const effect = answer.effect;
    const option = action?.kind === "ask" ? action.options[answer.optionIndex]?.effect : null;
    if (message?.origin?.kind !== "followUp" || !["ciPassed", "ciUnavailable"].includes(message.origin.reason) || option?.kind !== "prReview"
      || JSON.stringify(option) !== JSON.stringify(effect)) throw new Error("The review option does not match its notice.");
    const row = ports.responsibilities.get(effect.responsibilityId);
    const publication = row?.publication;
    if (effect.choice === "watch") {
      if (publication?.watch?.rearmedBy === decisionId) return;
      if (!row || publication?.state !== "opened" || publication.commit !== effect.headSha || !publication.watch
        || message.origin.eventKey !== `ciUnavailable:${row.id}:${tarsPrWatchEpisode(effect.headSha, publication.watch.startedAt)}`
        || !["expired", "unavailable"].includes(publication.watch.stopped ?? "")) throw new Error("The stopped watch changed. Refresh before continuing.");
      save(row, { ...publication, watch: { ...publication.watch, startedAt: now(), nextAt: now(), polls: 0, stopped: null, mergeReadFailures: 0, rearmedBy: decisionId } });
      return;
    }
    if (message.origin.reason !== "ciPassed") throw new Error("A passing-check notice is required.");
    if (publication?.watch?.reviewHead === effect.headSha && publication.watch.reviewChoice === effect.choice) return;
    if (!row || publication?.state !== "opened" || publication.commit !== effect.headSha
      || publication.checks?.headSha !== effect.headSha || (publication.checks.state !== "passed" && !(effect.choice === "ready" && publication.watch?.stopped === "expired")) || !publication.watch
      || publication.watch.stopped === "closed" || isTarsPrWatchMerged(publication.watch.stopped) || row.executionPending || row.agentRunId !== publication.agentRunId
      || (row.state !== "completed" && row.state !== "resultReady")) throw new Error("The published head changed. Refresh its checks.");
    if (effect.choice === "ready") {
      const live = await read(row);
      if (live.closed || live.branch !== publication.branch || live.checks.headSha !== effect.headSha || live.checks.state !== "passed")
        throw new Error("The pull request is no longer ready for review.");
      const current = ports.responsibilities.get(row.id);
      if (current?.revision !== row.revision) throw new Error("The work changed while confirming review.");
      if (live.draft) {
        const result = await ports.run("gh", ["pr", "ready", String(publication.number)], live.cwd);
        if (!result.ok) throw new Error("The pull request could not be marked ready for review.");
      }
    }
    // A lost acknowledgement is safe to retry: live isDraft=false skips the write.
    const current = ports.responsibilities.get(row.id);
    if (current?.publication?.commit === effect.headSha) ports.responsibilities.patch(row.id, current.revision,
      { publication: { ...current.publication, watch: { ...current.publication.watch!, reviewHead: effect.headSha, reviewChoice: effect.choice } } }, now());
  }
  return {
    tick,
    start() { if (timer) return; stopped = false; void tick(); timer = setInterval(() => { void tick(); }, 5_000); timer.unref?.(); },
    stop() { stopped = true; if (timer) clearInterval(timer); timer = null; },
    confirm(raw: unknown) {
      const { decisionId } = TarsPrReviewInputSchema.parse(raw);
      const prior = confirming.get(decisionId);
      if (prior) return prior;
      const promise = confirm(raw).finally(() => confirming.delete(decisionId));
      confirming.set(decisionId, promise); return promise;
    },
  };
}
