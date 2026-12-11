import { tarsCanUpdatePublication, tarsResultStanding } from "./publication";
import { isTarsFollowedRun, isTarsObservingUserRun } from "./ownership";
import { tarsMergeActionKey } from "./merge";
import { z } from "zod";
import type { TarsControlOperation, TarsResponsibility } from "./types";

/**
 * How independently Tars acts, as one choice. The host reads this table when
 * it admits a decision, the planner is told its result, and Settings shows it,
 * so the three cannot drift.
 *
 * - `careful`: starting, reordering and continuing work wait for Confirm.
 * - `balanced` and `handsOff`: reversible controls of admitted work apply for
 *   user messages and automatic follow-ups. Budgets and publication need
 *   host-owned evidence; no level bypasses ownership or publication guards.
 * - Merging a published pull request (`merge`, `autoMerge`) applies when the
 *   user asked for it and the level is not `careful`. A follow-up Tars started
 *   by itself never merges on its own: only `autoMerge` applies, at `handsOff`,
 *   for work whose completion goal is `merge` (`tarsMergeMode`).
 */
export const TARS_AUTONOMY_LEVELS = ["careful", "balanced", "handsOff"] as const;
export const TarsAutonomyLevelSchema = z.enum(TARS_AUTONOMY_LEVELS);
export type TarsAutonomyLevel = z.infer<typeof TarsAutonomyLevelSchema>;
/** An absent level (profiles saved before levels existed) is this one. */
export const TARS_DEFAULT_AUTONOMY: TarsAutonomyLevel = "balanced";

export const TARS_NEVER_RULES_MAX = 12;
export const TARS_NEVER_RULE_MAX_CHARS = 200;
/** The user's own "never do" rules, in plain language. Guidance for Tars and a reason to ask first; not a technical block. */
export const TarsNeverRulesSchema = z.array(z.string().trim().min(1).max(TARS_NEVER_RULE_MAX_CHARS)).max(TARS_NEVER_RULES_MAX)
  // i18n-ignore: schema diagnostic, not user-facing copy
  .refine((rules) => new Set(rules.map((rule) => rule.toLocaleLowerCase())).size === rules.length, "Each rule is listed once.");

/**
 * Controls that return authority to Tars, let its run continue or end work.
 * At the careful level a model-proposed one waits for the user's confirming
 * click; pause and takeover, which only reduce Tars's authority, apply at
 * once. `startNow` only changes when already admitted work starts, but careful
 * still asks before it.
 */
export const TARS_CONFIRMED_OPERATIONS: ReadonlySet<TarsControlOperation> = new Set([
  "resume", "handBack", "cancel", "acceptCompletion", "retryStage", "skipStage", "signOff",
  // Answering for the user in the task: the card shows the exact request, answers or words first.
  "approve", "answer", "message", "requestChanges",
]);
/**
 * Effects that cannot be undone. They are never a default: no recommended
 * option, no Enter, no "yes". An approved tool call runs at once.
 */
export const TARS_IRREVERSIBLE_OPERATIONS: ReadonlySet<TarsControlOperation> = new Set(["cancel", "acceptCompletion", "skipStage", "approve"]);

/**
 * Every act Tars can propose, by the name the policy table and Settings use. A
 * question (`ask`) is never an act. `extend` is gone: runs no longer stop at a
 * turn limit, so a stored `extend` control maps to no key and waits to be refused.
 */
export const TARS_ACTION_KEYS = [
  "show", "workspaceEdit", "workspaceReplace",
  "delegate", "reprioritize", "startNow", "pause", "takeover", "deny",
  "resume", "retryStage", "handBack", "signOff", "answer", "message", "requestChanges", "clear",
  "cancel", "skipStage", "acceptCompletion", "approve", "publish", "merge", "autoMerge",
] as const;
export type TarsActionKey = (typeof TARS_ACTION_KEYS)[number];

/** Saved standing permission; null scopes it to every repository. */
export const TARS_ALLOW_RULES_MAX = 24;
export const TarsAllowRuleSchema = z.object({
  // i18n-ignore: schema diagnostic, not user-facing copy
  key: z.enum(TARS_ACTION_KEYS).refine((key) => key !== "merge" && key !== "autoMerge", "A merge cannot be undone, so no standing rule allows it."),
  repositoryPath: z.string().trim().min(1).max(4_096).nullable(),
  /** When the user saved it from a card: its record sits there in the transcript. Settings-made rules have none. */
  savedAt: z.string().datetime().optional(),
}).strict();
export type TarsAllowRule = z.infer<typeof TarsAllowRuleSchema>;
/** A saved rule for a retired act (`extend`) is dropped on read rather than failing the whole settings row. */
export const TarsAllowRulesSchema = z.preprocess(
  (rules) => Array.isArray(rules) ? rules.filter((rule) => !(rule && typeof rule === "object" && (rule as { key?: unknown }).key === "extend")) : rules,
  z.array(TarsAllowRuleSchema).max(TARS_ALLOW_RULES_MAX),
);
export function sameTarsAllowRule(left: TarsAllowRule, right: TarsAllowRule): boolean {
  return left.key === right.key && left.repositoryPath === right.repositoryPath;
}

/** `auto`: the host applies it when Tars proposes it. `confirm`: it waits for the user on a card. */
export type TarsActionMode = "auto" | "confirm";
/** Whose message proposed the action: the user's own words (or their chosen answer), or a follow-up Tars started by itself. */
export type TarsActionOrigin = "user" | "automatic";

/** User decisions at every level: irreversible effects, answers and transfers of authority. */
export const TARS_ALWAYS_CONFIRMED: ReadonlySet<TarsActionKey> = new Set<TarsActionKey>([...TARS_IRREVERSIBLE_OPERATIONS as ReadonlySet<TarsActionKey>, "handBack", "signOff", "answer", "clear"]);
/** `careful` adds a confirmation to these, which the default applies at once. */
const CAREFUL_CONFIRMED: ReadonlySet<TarsActionKey> = new Set(["delegate", "reprioritize", "startNow", "workspaceReplace"]);
/** Both automatic levels instruct or continue only work Tars already owns. */
const REVERSIBLE_APPLIED: ReadonlySet<TarsActionKey> = new Set(["resume", "retryStage", "message", "requestChanges"]);
/** Only reduce what Tars does (or refuse a tool request): never delayed, at any level or for any rule. */
const TARS_REDUCING: ReadonlySet<TarsActionKey> = new Set(["pause", "takeover", "deny"]);

/** Merging cannot be undone: a saved allow rule never applies it, and it is never a card's default option. */
export const TARS_MERGE_KEYS: ReadonlySet<TarsActionKey> = new Set(["merge", "autoMerge"]);

/**
 * How a merge is admitted. The user's own request applies it unless the level
 * is `careful`. An automatic follow-up never merges now by itself; it may
 * queue an auto-merge only at `handsOff` for work the user gave a `merge` goal.
 */
function tarsMergeMode(key: TarsActionKey, level: TarsAutonomyLevel, origin: TarsActionOrigin, context: TarsActionContext): TarsActionMode {
  if (origin === "user") return level === "careful" ? "confirm" : "auto";
  return key === "autoMerge" && level === "handsOff" && context.responsibility?.completionGoal === "merge" ? "auto" : "confirm";
}

function defaultMode(key: TarsActionKey): TarsActionMode {
  if (key === "publish" || key === "clear" || key === "merge" || key === "autoMerge") return "confirm";
  if (key === "workspaceEdit" || key === "workspaceReplace") return "auto";
  if (key === "show" || key === "delegate" || key === "reprioritize") return "auto";
  return TARS_CONFIRMED_OPERATIONS.has(key) ? "confirm" : "auto";
}

/** Evidence read by the host at admission, never supplied by the model. */
export interface TarsActionContext {
  /** Host-verified, complete ordinary question within this responsibility. */
  ownedQuestion?: boolean;
  allowRules?: readonly TarsAllowRule[];
  repositoryPath?: string | null;
  responsibility?: Pick<TarsResponsibility, "completionGoal" | "state" | "agentRunId" | "resultVerifiedRunId" | "resultUnverifiedRunId" | "executionPending" | "executionWorkspaceId" | "publication" | "detailCode"> &
    Partial<Pick<TarsResponsibility, "followedRunId" | "detailParams">> | null;
}

export function tarsHasAllowRule(key: TarsActionKey, context: TarsActionContext): boolean {
  return Boolean(context.allowRules?.some((rule) => rule.key === key && (rule.repositoryPath === null || rule.repositoryPath === context.repositoryPath)));
}

/**
 * The PR endpoint authorizes opening a PR for this exact execution's ended result: one Stave verified, or one the
 * run reported complete that Stave could not verify, whose pull request body says so (`tarsResultStanding`).
 */
export function tarsCanAutoPublish(row: TarsActionContext["responsibility"]): boolean {
  // A run the user started in the task was not assigned by Tars, and its report answers the user's own request:
  // its result is published only when the user confirms, during the run and after it ended.
  return Boolean(row && !isTarsFollowedRun(row) && (row.completionGoal === "pullRequest" || row.completionGoal === "merge")
    && row.state === "resultReady" && tarsResultStanding(row) !== null
    && row.executionWorkspaceId && !row.executionPending && row.detailCode !== "acceptedWithoutVerification"
    && (row.publication?.state !== "opened" || tarsCanUpdatePublication(row)));
}

/**
 * Both origins use the same policy; follow-up scope is separately enforced by host admission. Missing evidence asks first.
 * On a run the user started in the work's task (`isTarsObservingUserRun`), Tars holds no authority: every act waits
 * for the user's confirmation at every level and for every saved rule, except the user's own pause or takeover.
 */
export function tarsActionMode(key: TarsActionKey, level: TarsAutonomyLevel | null | undefined,
  origin: TarsActionOrigin = "user", context: TarsActionContext = {}): TarsActionMode {
  if (isTarsObservingUserRun(context.responsibility)) return origin === "user" && (key === "pause" || key === "takeover") ? "auto" : "confirm";
  // The result of a run the user started needs separate confirmation for publication and merge.
  if ((key === "publish" || TARS_MERGE_KEYS.has(key)) && isTarsFollowedRun(context.responsibility)) return "confirm";
  const chosen = TarsAutonomyLevelSchema.safeParse(level).success ? level! : TARS_DEFAULT_AUTONOMY;
  if (TARS_MERGE_KEYS.has(key)) return tarsMergeMode(key, chosen, origin, context);
  if (key === "answer" && chosen !== "careful" && context.ownedQuestion) return "auto";
  if (TARS_ALWAYS_CONFIRMED.has(key)) return "confirm";
  // A run paused at the turn limit of an earlier version may have waited for days: only the user's own Resume continues it.
  if (key === "resume" && context.responsibility?.detailCode === "runPaused" && context.responsibility.detailParams?.reason === "limit-reached") return "confirm";
  if (chosen !== "careful") {
    if (tarsHasAllowRule(key, context)) return "auto";
    if (REVERSIBLE_APPLIED.has(key)) return "auto";
    if (key === "publish") return tarsCanAutoPublish(context.responsibility) ? "auto" : "confirm";
  }
  return chosen === "careful" && CAREFUL_CONFIRMED.has(key) ? "confirm" : defaultMode(key);
}

/** The policy key of a decision action; null for a question, which is never applied by itself. */
export function tarsActionKey(action: { kind: string; operation?: string; mode?: string }): TarsActionKey | null {
  if (action.kind === "merge") return tarsMergeActionKey(action.mode);
  if (action.kind === "workspace") return ["replaceNotes", "removeTodo", "removeField", "removeResource"].includes(action.operation ?? "") ? "workspaceReplace" : "workspaceEdit";
  if (action.kind === "control") return (TARS_ACTION_KEYS as readonly string[]).includes(action.operation ?? "") ? action.operation as TarsActionKey : null;
  return action.kind === "ask" ? null : (TARS_ACTION_KEYS as readonly string[]).includes(action.kind) ? action.kind as TarsActionKey : null;
}

const ORDER: Readonly<Record<TarsAutonomyLevel, number>> = { careful: 0, balanced: 1, handsOff: 2 };

/**
 * The level one decision is admitted at: the more careful of the level saved
 * now and the level copied into the message when it was sent. Lowering the
 * level takes effect at once, and a message can never carry a looser level
 * than the settings hold.
 */
export function tarsEffectiveAutonomy(saved: TarsAutonomyLevel | null | undefined, message: TarsAutonomyLevel | null | undefined): TarsAutonomyLevel {
  const levels = [saved ?? TARS_DEFAULT_AUTONOMY, message ?? TARS_DEFAULT_AUTONOMY];
  return levels.reduce((left, right) => ORDER[left] <= ORDER[right] ? left : right);
}

/** What Stave offers no action for, so Tars cannot do it at any level. */
export const TARS_UNAVAILABLE_ACTIONS = ["deploy", "forcePush", "deleteBranches", "spendMoney", "contactOthers"] as const;
export type TarsUnavailableAction = (typeof TARS_UNAVAILABLE_ACTIONS)[number];

/** What Settings shows for a level: read from `tarsActionMode`, the same function the host admits with. */
export function tarsAutonomySummary(level: TarsAutonomyLevel): { auto: TarsActionKey[]; confirm: TarsActionKey[]; never: readonly TarsUnavailableAction[] } {
  return {
    auto: TARS_ACTION_KEYS.filter((key) => tarsActionMode(key, level) === "auto"),
    confirm: TARS_ACTION_KEYS.filter((key) => tarsActionMode(key, level) === "confirm"),
    never: TARS_UNAVAILABLE_ACTIONS,
  };
}

/** Words a rule may use for an action, in the two interface languages. Matched as whole words. */
// i18n-ignore: matching vocabulary for the user's own rules, never rendered
const ACTION_WORDS: Readonly<Partial<Record<TarsActionKey, readonly string[]>>> = {
  workspaceEdit: ["notes", "todo", "field", "resource", "메모", "할 일", "필드", "자료"],
  workspaceReplace: ["replace", "remove", "notes", "todo", "field", "resource", "삭제", "메모", "할 일", "필드", "자료"],
  delegate: ["delegate", "new work", "start work", "위임", "새 작업"],
  reprioritize: ["priority", "reprioritize", "reorder", "우선순위"],
  startNow: ["start now", "바로 시작", "바로 실행"],
  resume: ["resume", "재개"],
  retryStage: ["retry", "재시도"],
  handBack: ["hand back", "돌려"],
  signOff: ["sign off", "sign-off", "사인오프"],
  answer: ["answer", "답변"],
  message: ["message", "메시지"],
  requestChanges: ["request changes", "변경 요청"],
  clear: ["clear", "지우", "정리"],
  cancel: ["cancel", "취소"],
  skipStage: ["skip", "건너뛰"],
  acceptCompletion: ["accept", "완료 처리"],
  approve: ["approve", "approval", "승인"],
  publish: ["publish", "pull request", "pr", "push", "commit", "푸시", "커밋", "게시"],
  merge: ["merge", "pull request", "pr", "머지", "병합"],
  autoMerge: ["merge", "auto-merge", "automerge", "pull request", "pr", "머지", "병합"],
};

/** Why a rule matched: it names the action, the repository or a branch of the target. */
export const TarsNeverRuleMatchSchema = z.object({
  rule: z.string().min(1).max(TARS_NEVER_RULE_MAX_CHARS),
  why: z.enum(["action", "repository", "branch"]),
  /** The word of the rule that matched: the action word, the repository's name or the branch. */
  value: z.string().min(1).max(300),
}).strict();
export type TarsNeverRuleMatch = z.infer<typeof TarsNeverRuleMatchSchema>;

export interface TarsNeverRuleSubject {
  key: TarsActionKey;
  /** The repository's folder name. */
  repository?: string | null;
  branches?: ReadonlyArray<string | null | undefined>;
}

/** Whether `text` holds `word` as a whole word: not inside a longer ASCII word, so `main` never matches `domain`. */
function mentions(text: string, word: string) {
  const needle = word.trim().toLocaleLowerCase();
  if (needle.length < 2) return false;
  for (let from = text.indexOf(needle); from !== -1; from = text.indexOf(needle, from + 1)) {
    const before = text[from - 1];
    const after = text[from + needle.length];
    if (!(before && /[a-z0-9]/.test(before)) && !(after && /[a-z0-9]/.test(after))) return true;
  }
  return false;
}

/**
 * The rules that plainly concern a proposed action: a rule matches when its
 * text names the action, the target repository or one of its branches as a
 * whole word. Nothing is inferred beyond those words, so every match can be
 * explained on the card by the word that caused it. One match per rule.
 */
export function matchTarsNeverRules(rules: readonly string[] | null | undefined, subject: TarsNeverRuleSubject): TarsNeverRuleMatch[] {
  const branches = [...new Set((subject.branches ?? []).filter((branch): branch is string => Boolean(branch?.trim())))];
  return (rules ?? []).flatMap((rule): TarsNeverRuleMatch[] => {
    const text = rule.toLocaleLowerCase();
    const repository = subject.repository && mentions(text, subject.repository) ? subject.repository : null;
    if (repository) return [{ rule, why: "repository", value: repository }];
    const branch = branches.find((candidate) => mentions(text, candidate));
    if (branch) return [{ rule, why: "branch", value: branch }];
    const word = (ACTION_WORDS[subject.key] ?? []).find((candidate) => mentions(text, candidate));
    return word ? [{ rule, why: "action", value: word }] : [];
  });
}

/**
 * The host's verdict for one proposed action: its level's mode, tightened to
 * `confirm` when one of the user's rules matches. A rule only ever adds a
 * confirmation; it never delays an action that reduces what Tars does.
 */
export function tarsActionDisposition(args: { key: TarsActionKey; level: TarsAutonomyLevel | null | undefined; origin?: TarsActionOrigin; context?: TarsActionContext; matches?: readonly TarsNeverRuleMatch[] }): TarsActionMode {
  const mode = tarsActionMode(args.key, args.level, args.origin, args.context);
  return mode === "auto" && args.matches?.length && !TARS_REDUCING.has(args.key) && args.key !== "show" ? "confirm" : mode;
}

/** The folder name a repository path ends in, as rules and cards name it. */
export function tarsRepositoryName(repositoryPath: string | null | undefined): string | null {
  return repositoryPath ? repositoryPath.split(/[\\/]/).filter(Boolean).at(-1) ?? null : null;
}
