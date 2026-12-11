import type { TarsAutonomyLevel } from "./autonomy";
import { freeTarsProfileName, tarsProfileTemplateText, type TarsProfileTemplate } from "./profile-templates";
import {
  TARS_PROFILE_DEFAULT_CONCURRENT_WORK, TARS_PROFILE_INSTRUCTIONS_MAX_CHARS, TARS_PROFILE_NAME_MAX_CHARS, TARS_PROFILE_PURPOSE_MAX_CHARS, tarsProfileNameKey,
  type CreateTarsProfileInput, type TarsProfile, type TarsProfileModel, type UpdateTarsProfileInput,
} from "./profiles";

/** What the profile dialog edits. Nothing here is saved until the dialog's Create or Save is pressed. */
export interface TarsProfileDraft {
  name: string;
  purpose: string;
  instructions: string;
  /** Empty: every repository. */
  repositoryScope: string[];
  /** Null: the global Tars setting. */
  autonomy: TarsAutonomyLevel | null;
  model: TarsProfileModel | null;
  /** Null: no limit of the profile's own. */
  maxConcurrentWork: number | null;
}

export const EMPTY_TARS_PROFILE_DRAFT: TarsProfileDraft = Object.freeze({ name: "", purpose: "", instructions: "", repositoryScope: [], autonomy: null, model: null,
  maxConcurrentWork: TARS_PROFILE_DEFAULT_CONCURRENT_WORK }) as TarsProfileDraft;

export function tarsProfileDraftOf(profile: TarsProfile): TarsProfileDraft {
  return { name: profile.name, purpose: profile.purpose, instructions: profile.instructions, repositoryScope: [...profile.repositoryScope],
    autonomy: profile.autonomy, model: profile.model, maxConcurrentWork: profile.maxConcurrentWork };
}

/**
 * A template's draft in the interface language. Its name is made free among
 * the active profiles, so creating from the same template twice does not end
 * in a refused name. The repositories, autonomy and model already chosen stay.
 */
export function tarsProfileDraftFromTemplate(template: TarsProfileTemplate, t: (key: string) => string, profiles: readonly Pick<TarsProfile, "name" | "archivedAt">[],
  current: TarsProfileDraft = EMPTY_TARS_PROFILE_DRAFT): TarsProfileDraft {
  const text = tarsProfileTemplateText(template.id, t);
  return { ...current, name: freeTarsProfileName(text.name, profiles.filter((profile) => !profile.archivedAt).map((profile) => profile.name), TARS_PROFILE_NAME_MAX_CHARS),
    purpose: text.purpose.slice(0, TARS_PROFILE_PURPOSE_MAX_CHARS), instructions: text.instructions.slice(0, TARS_PROFILE_INSTRUCTIONS_MAX_CHARS),
    maxConcurrentWork: template.maxConcurrentWork };
}

/** What a suggestion puts in the form: a template, the repositories it would work in, and a name when it has one of its own. */
export interface TarsProfileSuggestionChoice {
  template: TarsProfileTemplate["id"];
  repositoryScope: string[];
  name?: string;
}

/** The draft a suggestion fills: its template's texts, its repositories, and its own name made free among the active profiles. */
export function tarsProfileDraftFromSuggestion(choice: TarsProfileSuggestionChoice, template: TarsProfileTemplate, t: (key: string) => string,
  profiles: readonly Pick<TarsProfile, "name" | "archivedAt">[], current: TarsProfileDraft = EMPTY_TARS_PROFILE_DRAFT): TarsProfileDraft {
  const draft = tarsProfileDraftFromTemplate(template, t, profiles, current);
  return { ...draft, repositoryScope: [...choice.repositoryScope],
    ...(choice.name ? { name: freeTarsProfileName(choice.name, profiles.filter((profile) => !profile.archivedAt).map((profile) => profile.name), TARS_PROFILE_NAME_MAX_CHARS) } : {}) };
}

export type TarsProfileDraftProblem = "nameMissing" | "nameTaken" | "scopeMissing";

/**
 * What stops the draft from being saved, checked before the request is sent;
 * the host checks the same again. `limited` is the dialog's "only these
 * repositories" choice, which needs at least one repository.
 */
export function tarsProfileDraftProblem(draft: TarsProfileDraft, options: { limited: boolean; others: readonly Pick<TarsProfile, "name" | "archivedAt">[] }): TarsProfileDraftProblem | null {
  const name = draft.name.trim();
  if (!name) return "nameMissing";
  if (options.others.some((profile) => !profile.archivedAt && tarsProfileNameKey(profile.name) === tarsProfileNameKey(name))) return "nameTaken";
  if (options.limited && !draft.repositoryScope.length) return "scopeMissing";
  return null;
}

/** The purpose is one line: line breaks typed or pasted become spaces. */
function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, " ").trim();
}

function normalized(draft: TarsProfileDraft) {
  return { name: draft.name.trim(), purpose: oneLine(draft.purpose), instructions: draft.instructions.trim(), repositoryScope: draft.repositoryScope,
    autonomy: draft.autonomy, model: draft.model, maxConcurrentWork: draft.maxConcurrentWork };
}

export function tarsProfileCreateInput(draft: TarsProfileDraft, requestId: string): CreateTarsProfileInput {
  return { requestId, ...normalized(draft) };
}

export function tarsProfileUpdateInput(id: string, draft: TarsProfileDraft): UpdateTarsProfileInput {
  return { id, ...normalized(draft) };
}
