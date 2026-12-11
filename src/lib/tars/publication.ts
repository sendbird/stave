import { z } from "zod";
import { isTarsPrWatchMerged, TarsPrChecksSchema, TarsPrWatchSchema } from "./pr-checks";
// Its own imports of the contracts are types only, so this adds no cycle.
import { tarsMergeArchivePending, type TarsMergeArchive } from "./merge-archive";

/**
 * Publishing a responsibility's verified work: commit, push and a draft pull
 * request, done by the host only after the user confirms one card. Words (a
 * `publish` proposal) and clicks (the card opened from the tray or the
 * report) converge on the host's one publish path; nothing here merges,
 * deploys or force-pushes.
 *
 * This module is imported by the responsibility and conversation contracts,
 * so it imports neither of them.
 */

const IdSchema = z.string().trim().min(1).max(256);
const RevisionSchema = z.number().int().min(1);
const TimestampSchema = z.iso.datetime();
const ErrorSchema = z.string().trim().min(1).max(2_000);
/** Git refuses longer ref names on most filesystems; a responsibility's branch is far shorter. */
const BranchSchema = z.string().trim().min(1).max(255);
const UrlSchema = z.string().trim().max(2_048).regex(/^https?:\/\/\S+$/);

/** GitHub's pull request title limit. */
export const TARS_PUBLISH_TITLE_MAX_CHARS = 256;
export const TARS_PUBLISH_COMMIT_MESSAGE_MAX_CHARS = 2_000;
/** Below GitHub's 65,536-character body limit. */
export const TARS_PUBLISH_BODY_MAX_CHARS = 60_000;

/** The publish steps, in order; a retry resumes at the step that failed. */
export const TarsPublicationStepSchema = z.enum(["commit", "push", "pr"]);
export type TarsPublicationStep = z.infer<typeof TarsPublicationStepSchema>;

/**
 * `committing` while the commit step runs, `committed` and `pushed` after
 * those steps, `opened` once the draft pull request exists (or one that
 * already existed for the branch was recorded), `failed` with the step that
 * failed. A host restart turns an unfinished state into `failed`.
 */
export const TarsPublicationStateSchema = z.enum(["committing", "committed", "pushed", "opened", "failed"]);
export type TarsPublicationState = z.infer<typeof TarsPublicationStateSchema>;

/**
 * Why the host refused or could not finish a publish. The interface
 * translates the code; the English `error` beside it is a diagnostic.
 * - `notOwned`: no such responsibility of Tars.
 * - `notCompleted`: the work has not completed.
 * - `notVerified`: it completed only because the user accepted it without a Stave-verified check.
 * - `stale`: the work changed since the card was shown. A base that is missing on origin is not this: the remote default replaces it.
 * - `noWorkspace`: its execution workspace is missing.
 * - `noChanges`: nothing uncommitted and no commit ahead of the base branch.
 * - `noRemote`: no `origin` remote, or it is not a GitHub repository.
 * - `baseUnavailable`: origin could not be read, or the base is missing and origin names no default branch that can replace it.
 * - `ghUnavailable`: the GitHub CLI is missing or not signed in.
 * - `wrongBranch`: the workspace is not on the work's branch, or that branch is the base branch.
 * - `alreadyPublished`: its draft pull request is already open.
 * - `inProgress`: another publish of the same work is running.
 * - `publishFailed`: a step failed; the diagnostic says which and why.
 * - `notByFollowUp`: a proposal falls outside its automatic follow-up scope.
 */
export const TarsPublishReasonSchema = z.enum([
  "notOwned", "notCompleted", "notVerified", "stale", "noWorkspace", "noChanges", "noRemote", "ghUnavailable",
  "wrongBranch", "alreadyPublished", "inProgress", "publishFailed", "notByFollowUp", "unknown",
  "baseUnavailable",
]);
export type TarsPublishReason = z.infer<typeof TarsPublishReasonSchema>;

/** The publish state saved on the responsibility, written only by the host. */
export const TarsPublicationSchema = z.object({
  /** The execution whose result the host published; absent on older records. */
  agentRunId: IdSchema.optional(),
  checks: TarsPrChecksSchema.optional(),
  watch: TarsPrWatchSchema.optional(),
  state: TarsPublicationStateSchema,
  /** The step a retry resumes; only a failed publication has one. */
  failedStep: TarsPublicationStepSchema.nullable(),
  /** The commit the work was published as, once committed. */
  commit: z.string().regex(/^[0-9a-f]{7,64}$/).nullable(),
  /** The head branch pushed and named in the pull request. */
  branch: BranchSchema,
  /** The branch the pull request targets; never pushed to. */
  base: BranchSchema,
  /** The intended base, missing on origin, when the pull request targets the remote default instead. */
  sourceBase: BranchSchema.optional(),
  commitMessage: z.string().trim().min(1).max(TARS_PUBLISH_COMMIT_MESSAGE_MAX_CHARS),
  title: z.string().trim().min(1).max(TARS_PUBLISH_TITLE_MAX_CHARS),
  url: UrlSchema.nullable(),
  number: z.number().int().min(1).nullable(),
  /** The pull request already existed for the branch; its URL was recorded instead of opening another. */
  existing: z.boolean().optional(),
  error: ErrorSchema.nullable(),
  reason: TarsPublishReasonSchema.nullable(),
  updatedAt: TimestampSchema,
}).strict().superRefine((publication, context) => {
  const failed = publication.state === "failed";
  const consistent = failed === (publication.failedStep !== null) && failed === (publication.error !== null)
    && (publication.state !== "opened" || publication.url !== null);
  // i18n-ignore: persisted-state integrity diagnostic, not user-facing copy
  if (!consistent) context.addIssue({ code: "custom", message: "Publication state and outcome fields disagree." });
});
export type TarsPublication = z.infer<typeof TarsPublicationSchema>;

/**
 * The model's proposal to publish one completed responsibility at the
 * revision it saw. The host records the proposal and applies it automatically
 * only for a verified PR goal allowed by policy; otherwise its card waits.
 */
export const TarsPublishActionSchema = z.object({
  kind: z.literal("publish"),
  responsibilityId: IdSchema,
  expectedRevision: RevisionSchema,
}).strict();
export type TarsPublishAction = z.infer<typeof TarsPublishActionSchema>;

/** Card confirmation, or host-authorized automatic draft publication. */
export const TarsPublishSourceSchema = z.enum(["click", "key", "automatic"]);
export type TarsPublishSource = z.infer<typeof TarsPublishSourceSchema>;

const NO_NUL = (value: string) => !value.includes("\u0000");
const singleLine = (value: string) => !/[\r\n]/.test(value);

/**
 * A card confirmation or host-authorized automatic publication. The host derives
 * (repository, base, head, the body) itself; expectedBase binds the confirmation
 * to the preview, except that a base missing on origin is replaced by the remote
 * default without asking again. `publish:<message>:<index>` confirms that word
 * proposal and must repeat it exactly; any other request id is a click on a
 * card opened from the tray or the report.
 */
export const TarsPublishInputSchema = z.object({
  requestId: IdSchema.regex(/^[A-Za-z0-9._:-]+$/),
  responsibilityId: IdSchema,
  expectedRevision: RevisionSchema,
  expectedBase: BranchSchema.optional(),
  // i18n-ignore: schema diagnostic, not user-facing copy
  commitMessage: z.string().trim().min(1).max(TARS_PUBLISH_COMMIT_MESSAGE_MAX_CHARS).refine(NO_NUL, "The commit message has a NUL character."),
  // i18n-ignore: schema diagnostic, not user-facing copy
  title: z.string().trim().min(1).max(TARS_PUBLISH_TITLE_MAX_CHARS).refine((value) => NO_NUL(value) && singleLine(value), "The title is one line."),
  source: TarsPublishSourceSchema,
}).strict();
export type TarsPublishInput = z.infer<typeof TarsPublishInputSchema>;

export const TarsPublishPreviewInputSchema = z.object({ responsibilityId: IdSchema }).strict();
export type TarsPublishPreviewInput = z.infer<typeof TarsPublishPreviewInputSchema>;

/**
 * What the card shows before the user confirms, read by the host: where the
 * work would go and what the pull request would say. `reason` null means the
 * host would publish it now; the confirmation checks everything again.
 */
export const TarsPublishPreviewSchema = z.object({
  responsibilityId: IdSchema,
  revision: RevisionSchema,
  reason: TarsPublishReasonSchema.nullable(),
  /** `owner/name` when GitHub resolved it, otherwise the repository folder. */
  repository: z.string().trim().min(1).max(300).nullable(),
  repositoryUrl: UrlSchema.nullable(),
  base: BranchSchema.nullable(),
  /** The intended base, missing on origin, when publishing uses the remote default instead. */
  sourceBase: BranchSchema.optional(),
  head: BranchSchema.nullable(),
  /** Uncommitted changed files and files changed by commits ahead of the base; null when unread. */
  changedFiles: z.number().int().min(0).nullable(),
  body: z.string().max(TARS_PUBLISH_BODY_MAX_CHARS),
  publication: TarsPublicationSchema.nullable(),
}).strict();
export type TarsPublishPreview = z.infer<typeof TarsPublishPreviewSchema>;

export const TarsPublishProposalRefSchema = z.object({
  messageId: IdSchema,
  actionIndex: z.number().int().min(0).max(7),
}).strict();
export type TarsPublishProposalRef = z.infer<typeof TarsPublishProposalRefSchema>;

/**
 * One confirmation and its outcome, in the conversation. `applied` means the
 * draft pull request is open (or already was); `rejected` carries the
 * refusal or the failed step. Never a user message or a model proposal.
 */
export const TarsPublishRecordSchema = z.object({
  requestId: IdSchema,
  source: TarsPublishSourceSchema,
  requestHash: z.string().regex(/^[a-f0-9]{64}$/),
  responsibilityId: IdSchema,
  expectedRevision: RevisionSchema,
  expectedBase: TarsPublishInputSchema.shape.expectedBase,
  commitMessage: TarsPublishInputSchema.shape.commitMessage,
  title: TarsPublishInputSchema.shape.title,
  /** The word proposal this confirmed; null for a card opened by a click. */
  proposal: TarsPublishProposalRefSchema.nullable(),
  status: z.enum(["pending", "awaitingConfirmation", "applied", "rejected"]),
  reason: TarsPublishReasonSchema.nullable(),
  error: ErrorSchema.nullable(),
  url: UrlSchema.nullable(),
  number: z.number().int().min(1).nullable(),
  existing: z.boolean().optional(),
  /** The branch the pull request was opened against; absent on a rejected record and on older ones. */
  base: BranchSchema.optional(),
  /** The intended base that was missing on origin, when `base` is the remote default that replaced it. */
  sourceBase: BranchSchema.optional(),
  revision: RevisionSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
}).strict().superRefine((record, context) => {
  const rejected = record.status === "rejected";
  const consistent = rejected === (record.error !== null) && rejected === (record.reason !== null)
    && (record.status !== "applied" || record.url !== null);
  // i18n-ignore: persisted-state integrity diagnostic, not user-facing copy
  if (!consistent) context.addIssue({ code: "custom", message: "Publish record status and outcome fields disagree." });
});
export type TarsPublishRecord = z.infer<typeof TarsPublishRecordSchema>;

export const TarsPublishResultSchema = z.object({
  record: TarsPublishRecordSchema,
}).strict();
export type TarsPublishResult = z.infer<typeof TarsPublishResultSchema>;

export type TarsRemoteWorkBranch = {
  branch: string;
  status: "present" | "missing" | "unavailable";
  commit: string | null;
};

/** A word proposal's confirmation request id; the card, the tray and the report join one record with it. */
export function tarsPublishProposalRequestId(messageId: string, actionIndex: number) {
  return `publish:${messageId}:${actionIndex}`;
}
export function parseTarsPublishProposalRequestId(requestId: string): TarsPublishProposalRef | null {
  const match = /^publish:([A-Za-z0-9._-]+):([0-7])$/.exec(requestId);
  return match ? { messageId: match[1]!, actionIndex: Number(match[2]) } : null;
}

/** The head branch of a responsibility: its admitted branch, or `tars/<id>` for work admitted before branch names. */
export function tarsPublishHeadBranch(row: { id: string; branchName?: string }) {
  return row.branchName ?? `tars/${row.id}`;
}

/** Whether a publication is between steps: a confirmation is running, or was interrupted before a restart marked it failed. */
export function isTarsPublicationUnfinished(publication: Pick<TarsPublication, "state"> | null | undefined) {
  return publication?.state === "committing" || publication?.state === "committed" || publication?.state === "pushed";
}

/** The step a publication resumes at: the failed step, else the one after the last finished step. */
export function tarsPublicationResumeStep(publication: Pick<TarsPublication, "state" | "failedStep"> | null | undefined): TarsPublicationStep | null {
  if (!publication) return "commit";
  switch (publication.state) {
    case "committing": return "commit";
    case "committed": return "push";
    case "pushed": return "pr";
    case "opened": return null;
    case "failed": return publication.failedStep ?? "commit";
  }
}

/** Conventional Commits types offered on the card, most common first. */
export const TARS_COMMIT_TYPES = ["feat", "fix", "refactor", "perf", "docs", "test", "build", "ci", "chore", "style"] as const;
export type TarsCommitType = (typeof TARS_COMMIT_TYPES)[number];
const COMMIT_SUBJECT = new RegExp(`^(${TARS_COMMIT_TYPES.join("|")})(\\([^)\\s]{1,40}\\))?(!)?:\\s*(.*)$`, "s");

/** Splits `type(scope)!: subject`; null when the message does not start with an offered type. */
export function parseTarsCommitSubject(message: string): { type: TarsCommitType; scope: string | null; breaking: boolean; subject: string } | null {
  const match = COMMIT_SUBJECT.exec(message.trim());
  if (!match) return null;
  return { type: match[1] as TarsCommitType, scope: match[2] ? match[2].slice(1, -1) : null, breaking: match[3] === "!", subject: match[4]!.trim() };
}

/** Replaces the type of a Conventional Commit message, keeping its scope and subject; prefixes one when it has none. */
export function withTarsCommitType(message: string, type: TarsCommitType): string {
  const parsed = parseTarsCommitSubject(message);
  if (!parsed) return `${type}: ${message.trim()}`;
  return `${type}${parsed.scope ? `(${parsed.scope})` : ""}${parsed.breaking ? "!" : ""}: ${parsed.subject}`;
}

/**
 * A plain capitalized word becomes lower case; acronyms, identifiers and
 * mixed-case names ("API", "DatePicker", "iOS") keep their spelling.
 */
function lowerWord(word: string) {
  return /^\p{Lu}[\p{Ll}'’-]*$/u.test(word) ? word.toLocaleLowerCase() : word;
}

/** The type a title suggests from its first word; `feat` otherwise. */
export function inferTarsCommitType(title: string): TarsCommitType {
  const first = title.trim().split(/\s+/)[0]?.toLocaleLowerCase() ?? "";
  if (/^(fix|fixes|fixed|repair|resolve|correct)$/.test(first)) return "fix";
  if (/^(refactor|simplify|restructure|rename|extract)$/.test(first)) return "refactor";
  if (/^(document|docs|doc)$/.test(first)) return "docs";
  if (/^(test|tests|cover)$/.test(first)) return "test";
  return "feat";
}

/**
 * The default commit subject and pull request title for a responsibility:
 * a Conventional Commit subject from its title in lower case, such as
 * `feat: add a slugify helper`. A title that already starts with a type keeps it.
 */
export function tarsDefaultCommitSubject(title: string, type?: TarsCommitType): string {
  const trimmed = title.trim().replace(/[.。]+$/u, "");
  const parsed = parseTarsCommitSubject(trimmed);
  if (parsed) return type ? withTarsCommitType(trimmed, type) : trimmed;
  const chosen = type ?? inferTarsCommitType(trimmed);
  // "Fix the flaky test" reads "fix: the flaky test", not "fix: fix the flaky test".
  const rest = chosen === "fix" ? trimmed.replace(/^fix(?:es|ed)?\s+(?=\S)/i, "") : trimmed;
  const subject = rest.split(/(\s+)/).map((part) => /\s/.test(part) ? part : lowerWord(part)).join("");
  return `${chosen}: ${subject}`.slice(0, TARS_PUBLISH_TITLE_MAX_CHARS);
}

/** The pull request number in a GitHub pull request URL. */
export function tarsPullRequestNumber(url: string): number | null {
  const match = /\/pull\/(\d{1,9})(?:[/?#]|$)/.exec(url);
  return match ? Number(match[1]) : null;
}

/**
 * How the current run's ended result stands, or null when the row records none for it:
 * `verified` by Stave, or `unverified` when the run reported a pull request or merge
 * goal's work complete and Stave could not confirm it. Verified work can open a ready PR. An unverified
 * result opens as a draft and says so in its body. A row restored from an older record
 * names no run and is neither.
 */
export function tarsResultStanding(row: { agentRunId?: string | null; resultVerifiedRunId?: string | null; resultUnverifiedRunId?: string | null }): "verified" | "unverified" | null {
  if (!row.agentRunId) return null;
  return row.resultVerifiedRunId === row.agentRunId ? "verified" : row.resultUnverifiedRunId === row.agentRunId ? "unverified" : null;
}

/** An open PR can receive a newly ended execution's result, on its original branch only. */
export function tarsCanUpdatePublication(row: { state: string; agentRunId?: string | null; resultVerifiedRunId?: string | null; resultUnverifiedRunId?: string | null;
  publication?: TarsPublication; executionPending?: boolean }) {
  return Boolean(row.publication?.state === "opened" && row.publication.number && row.publication.url
    && row.publication.watch?.stopped !== "closed" && !isTarsPrWatchMerged(row.publication.watch?.stopped) && row.publication.agentRunId && row.agentRunId
    && row.publication.agentRunId !== row.agentRunId && tarsResultStanding(row) !== null
    && row.state === "resultReady" && !row.executionPending);
}

/** A pull request as GitHub reports it, read by the host. */
export interface TarsObservedPullRequest {
  state: string;
  number: number;
  url: string;
  headRefName: string;
  headRefOid: string;
  baseRefName?: string;
  isCrossRepository?: boolean;
}

/**
 * A publication Stave recorded as failed whose commit GitHub shows merged.
 *
 * The pull request step can fail while the same commit still reaches a pull
 * request another way (the run opened it itself, or the user did), and that
 * pull request can merge. The saved record then keeps saying "failed, retry"
 * although nothing is left to publish, and a retry can only fail. Only a merge
 * of this exact commit from this exact branch settles it: an open or closed
 * pull request, another head or another branch changes nothing here, and a
 * publication that is between steps is left to its own run.
 *
 * Returns the patch that records what GitHub says: the publication as opened
 * and merged, and the work completed when its pull request or merge goal was
 * what kept its verified result waiting. Work this merge completes also gets
 * the record that archives its execution workspace (`merge-archive.ts`).
 */
export function tarsPublicationSettledByMerge(
  row: { state: string; completionGoal?: string | null; agentRunId?: string | null; resultVerifiedRunId?: string | null; resultUnverifiedRunId?: string | null;
    executionPending?: boolean; publication?: TarsPublication },
  pr: TarsObservedPullRequest,
  at: string,
): { publication: TarsPublication; state?: "completed"; mergeArchive?: TarsMergeArchive } | null {
  const publication = row.publication;
  if (publication?.state !== "failed" || !publication.commit) return null;
  if (pr.state !== "MERGED" || pr.isCrossRepository === true || pr.headRefName !== publication.branch) return null;
  if (pr.headRefOid.toLowerCase() !== publication.commit.toLowerCase()) return null;
  if (!Number.isInteger(pr.number) || pr.number < 1 || !/^https?:\/\/\S+$/.test(pr.url) || pr.url.length > 2_048) return null;
  const settled: TarsPublication = {
    ...publication, state: "opened", failedStep: null, error: null, reason: null, url: pr.url, number: pr.number,
    base: pr.baseRefName?.trim() || publication.base, existing: true,
    watch: { startedAt: at, nextAt: at, polls: 0, stopped: "merged", fixRounds: 0 }, updatedAt: at,
  };
  const ends = row.state === "resultReady" && !row.executionPending && (row.completionGoal === "pullRequest" || row.completionGoal === "merge")
    && Boolean(row.agentRunId) && publication.agentRunId === row.agentRunId && tarsResultStanding(row) !== null;
  return { publication: settled, ...(ends ? { state: "completed" as const, mergeArchive: tarsMergeArchivePending(publication.commit, at) } : {}) };
}
