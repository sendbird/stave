import { TARS_PROFILE_DEFAULT_CONCURRENT_WORK } from "./profiles";

/**
 * The starter templates of the New profile dialog. A template only fills the
 * dialog's fields; nothing is saved until the user presses Create, and every
 * field can be changed first. Their texts are in the locale files under
 * `shell:tars.profiles.templates.<id>`.
 */
export const TARS_PROFILE_TEMPLATE_IDS = ["general", "bugFixer", "prFinisher", "researcher", "docsKeeper", "uiPolisher"] as const;
export type TarsProfileTemplateId = (typeof TARS_PROFILE_TEMPLATE_IDS)[number];

export interface TarsProfileTemplate {
  id: TarsProfileTemplateId;
  /** How many of the profile's works run at once to start with. */
  maxConcurrentWork: number;
}

/** A pull request finisher follows several open pull requests at once; the others start with one work at a time. */
export const TARS_PROFILE_TEMPLATES: readonly TarsProfileTemplate[] = TARS_PROFILE_TEMPLATE_IDS.map((id) => ({
  id, maxConcurrentWork: id === "prFinisher" ? 3 : TARS_PROFILE_DEFAULT_CONCURRENT_WORK,
}));

export interface TarsProfileTemplateText { name: string; purpose: string; instructions: string }

/** A template's texts in the interface language, through the caller's translator. */
export function tarsProfileTemplateText(id: TarsProfileTemplateId, t: (key: string) => string): TarsProfileTemplateText {
  return { name: t(`shell:tars.profiles.templates.${id}.name`), purpose: t(`shell:tars.profiles.templates.${id}.purpose`),
    instructions: t(`shell:tars.profiles.templates.${id}.instructions`) };
}

/**
 * A name no active profile has: the wanted name, or the first of "name 2",
 * "name 3"... that is free, cut to the name limit.
 */
export function freeTarsProfileName(wanted: string, taken: readonly string[], max = 40): string {
  const used = new Set(taken.map((name) => name.trim().toLocaleLowerCase()));
  const base = wanted.trim().slice(0, max);
  if (!used.has(base.toLocaleLowerCase())) return base;
  for (let n = 2; n < 1_000; n++) {
    const suffix = ` ${n}`;
    const candidate = `${base.slice(0, max - suffix.length).trimEnd()}${suffix}`;
    if (!used.has(candidate.toLocaleLowerCase())) return candidate;
  }
  return base;
}
