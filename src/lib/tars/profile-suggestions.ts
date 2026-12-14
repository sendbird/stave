import { TARS_DEFAULT_PROFILE_ID, tarsProfileIdOf } from "./profile-id";
import type { TarsProfileTemplateId } from "./profile-templates";
import { normalizeTarsRepositoryPath, type TarsProfile } from "./profiles";
import type { TarsResponsibility } from "./types";

/**
 * Profile suggestions from the user's own recent work. Everything here is
 * counted on this device from the saved work: no model is asked and nothing
 * leaves the app. A suggestion only fills the New profile dialog.
 *
 * The sample is the work given to the default profile in the last
 * `TARS_PROFILE_SUGGESTION_WINDOW_DAYS` days: work that went to the one
 * general Tars and might have a profile of its own. Under
 * `TARS_PROFILE_SUGGESTION_MIN_SAMPLE` pieces of work nothing is suggested,
 * so a handful of requests never reads as a habit.
 */
export const TARS_PROFILE_SUGGESTION_WINDOW_DAYS = 60;
export const TARS_PROFILE_SUGGESTION_MIN_SAMPLE = 8;
export const TARS_PROFILE_SUGGESTION_MAX = 3;
/** A kind of work, or a repository, is a habit from this many pieces of work on. */
export const TARS_PROFILE_SUGGESTION_MIN_MATCHES = 4;
/** A kind of work is suggested from a quarter of the sample; a repository from half of it. */
export const TARS_PROFILE_SUGGESTION_KIND_SHARE = 0.25;
export const TARS_PROFILE_SUGGESTION_REPOSITORY_SHARE = 0.5;

/** The templates a kind of work can suggest; General is what the default profile already is. */
export const TARS_PROFILE_SUGGESTION_KINDS = ["bugFixer", "prFinisher", "researcher", "docsKeeper", "uiPolisher"] as const satisfies readonly TarsProfileTemplateId[];
export type TarsProfileSuggestionKind = (typeof TARS_PROFILE_SUGGESTION_KINDS)[number];

export interface TarsProfileSuggestion {
  /** Stable across reads, so a dismissal is remembered: `template:<id>` or `repository:<path>`. */
  id: string;
  /** The template that fills the form. A repository suggestion uses General, scoped to the repository. */
  template: TarsProfileTemplateId;
  /** Set for a repository suggestion: the repository the profile would work in. */
  repositoryPath?: string;
  /** How many pieces of work of the sample are behind the suggestion, and the sample's size: the evidence line. */
  matched: number;
  total: number;
}

type SuggestionRow = Pick<TarsResponsibility, "title" | "repositoryPath" | "createdAt" | "agentId" | "profileId">;

/**
 * What a piece of work was, read from its title (English or Korean) and the
 * agent it was given to. The first kind that matches wins, in this order, so
 * "fix the failing CI on the docs PR" is a fix. Null when the title says none.
 */
const KIND_PATTERNS: ReadonlyArray<readonly [TarsProfileSuggestionKind, RegExp]> = [
  ["bugFixer", /\b(fix(es|ed|ing)?|bug|bugs|crash(es|ed|ing)?|regression|broken|hotfix)\b|버그|오류|고쳐|고치|수정/i],
  ["prFinisher", /\b(prs?|pull requests?|review comments?|code review|merge conflicts?|rebase|failing checks?|ci)\b|풀 ?리퀘스트|리뷰|병합|충돌/i],
  ["docsKeeper", /\b(docs?|documentation|readme|changelog|guide|guides|release notes)\b|문서|가이드|릴리스 노트/i],
  ["uiPolisher", /\b(ui|ux|layout|spacing|alignment|padding|css|styles?|styling|dark mode|theme|responsive|polish)\b|화면|레이아웃|간격|정렬|디자인|스타일/i],
  ["researcher", /\b(investigat(e|es|ed|ing|ion)|research|find out|compare|analy[sz]e|audit|explain why|look into)\b|조사|분석|비교|알아봐|알아보/i],
];

export function classifyTarsWorkKind(row: Pick<TarsResponsibility, "title" | "agentId">): TarsProfileSuggestionKind | null {
  if (row.agentId === "debugger") return "bugFixer";
  return KIND_PATTERNS.find(([, pattern]) => pattern.test(row.title))?.[0] ?? null;
}

/** The order suggestions with the same evidence come in: the repository first, then the kinds as listed. */
const ORDER = ["repository", ...TARS_PROFILE_SUGGESTION_KINDS] as const;

/**
 * Up to three suggestions, the strongest first. The same input always gives
 * the same output: `now` is passed in, ties are ordered by a fixed list.
 *
 * - A kind of work is suggested when at least four pieces of work and a
 *   quarter of the sample were of that kind.
 * - A repository is suggested when the sample spans more than one repository,
 *   at least four pieces of work and half of the sample were in it, and no
 *   active profile's scope already names it.
 * - A suggestion the user dismissed is not made again.
 */
export function suggestTarsProfiles(input: {
  responsibilities: readonly SuggestionRow[];
  profiles: readonly Pick<TarsProfile, "id" | "repositoryScope" | "archivedAt">[];
  /** The current time in milliseconds. */
  now: number;
  dismissed?: readonly string[];
}): TarsProfileSuggestion[] {
  const since = input.now - TARS_PROFILE_SUGGESTION_WINDOW_DAYS * 86_400_000;
  const sample = input.responsibilities.filter((row) => {
    const created = Date.parse(row.createdAt);
    return tarsProfileIdOf(row) === TARS_DEFAULT_PROFILE_ID && Number.isFinite(created) && created >= since && created <= input.now;
  });
  const total = sample.length;
  if (total < TARS_PROFILE_SUGGESTION_MIN_SAMPLE) return [];
  const found: Array<TarsProfileSuggestion & { rank: number }> = [];

  const kinds = new Map<TarsProfileSuggestionKind, number>();
  for (const row of sample) {
    const kind = classifyTarsWorkKind(row);
    if (kind) kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  }
  for (const [kind, matched] of kinds) {
    if (matched >= TARS_PROFILE_SUGGESTION_MIN_MATCHES && matched / total >= TARS_PROFILE_SUGGESTION_KIND_SHARE)
      found.push({ id: `template:${kind}`, template: kind, matched, total, rank: ORDER.indexOf(kind) });
  }

  // The path as first written stands for its repository; different spellings of one path count together.
  const repositories = new Map<string, { path: string; matched: number }>();
  for (const row of sample) {
    const key = normalizeTarsRepositoryPath(row.repositoryPath);
    const entry = repositories.get(key) ?? { path: row.repositoryPath, matched: 0 };
    entry.matched += 1;
    repositories.set(key, entry);
  }
  if (repositories.size > 1) {
    const scoped = new Set(input.profiles.filter((profile) => !profile.archivedAt).flatMap((profile) => profile.repositoryScope.map(normalizeTarsRepositoryPath)));
    for (const [key, { path, matched }] of repositories) {
      if (matched >= TARS_PROFILE_SUGGESTION_MIN_MATCHES && matched / total >= TARS_PROFILE_SUGGESTION_REPOSITORY_SHARE && !scoped.has(key))
        found.push({ id: `repository:${key}`, template: "general", repositoryPath: path, matched, total, rank: 0 });
    }
  }

  const dismissed = new Set(input.dismissed ?? []);
  return found.filter((entry) => !dismissed.has(entry.id))
    .sort((a, b) => b.matched - a.matched || a.rank - b.rank || a.id.localeCompare(b.id))
    .slice(0, TARS_PROFILE_SUGGESTION_MAX)
    .map(({ rank: _rank, ...suggestion }) => suggestion);
}
