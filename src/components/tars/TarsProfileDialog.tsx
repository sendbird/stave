import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "@/i18n";
import { Checkbox } from "@/components/aui/components/Checkbox";
import { Select } from "@/components/aui/components/Select";
import { sx } from "@/components/aui/utils/stylex";
import { ModelSelector, buildAutoModelSelectorOption, buildModelEnrichmentFromCatalogs, buildModelSelectorOptions, buildModelSelectorValue } from "@/components/ai-elements/model-selector";
import { Button, Input } from "@/components/ui";
import { PromptTextarea } from "@/components/ai-elements/PromptTextarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useProviderModelCatalogs } from "@/lib/providers/use-provider-model-catalogs";
import { TARS_AUTONOMY_LEVELS, TARS_DEFAULT_AUTONOMY, TarsAutonomyLevelSchema, type TarsAutonomyLevel } from "@/lib/tars/autonomy";
import { TARS_EXECUTION_PROVIDERS } from "@/lib/tars/conversation";
import { EMPTY_TARS_PROFILE_DRAFT, tarsProfileDraftFromTemplate, tarsProfileDraftOf, tarsProfileDraftProblem, type TarsProfileDraft, tarsProfileDraftFromSuggestion, type TarsProfileSuggestionChoice } from "@/lib/tars/profile-form";
import { TARS_DEFAULT_PROFILE_ID, TARS_DEFAULT_PROFILE_NAME_MAX_CHARS } from "@/lib/tars/profile-id";
import { TARS_PROFILE_TEMPLATES, type TarsProfileTemplateId } from "@/lib/tars/profile-templates";
import {
  TARS_PROFILE_INSTRUCTIONS_MAX_CHARS, TARS_PROFILE_MAX_CONCURRENT_WORK, TARS_PROFILE_NAME_MAX_CHARS, TARS_PROFILE_PURPOSE_MAX_CHARS, normalizeTarsRepositoryPath,
  type TarsProfile, type TarsProfileRefusal,
} from "@/lib/tars/profiles";
import { useAppStore } from "@/store/app.store";
import { tarsStyles as base } from "./tars.styles";
import { tarsProfileStyles as styles } from "./tars-profiles.styles";

const INHERIT = "inherit";
const NO_LIMIT = "none";

export interface TarsProfileRepository { repositoryPath: string; repositoryName: string }

/** The outcome of a save: null when it was saved, else why not. */
export type TarsProfileSaveFailure = TarsProfileRefusal | "failed";

/**
 * The fields of one profile. Controlled: the dialog holds the draft and saves
 * nothing until its own button is pressed.
 */
export function TarsProfileFields({ draft, nameMaxLength = TARS_PROFILE_NAME_MAX_CHARS, limited, repositories, globalAutonomy, disabled, model, onChange, onLimitedChange }: {
  draft: TarsProfileDraft;
  nameMaxLength?: number;
  /** "Only these repositories" is chosen, even while none is ticked yet. */
  limited: boolean;
  repositories: readonly TarsProfileRepository[];
  /** The autonomy in Tars settings, named in the inherit option. */
  globalAutonomy: TarsAutonomyLevel;
  disabled?: boolean;
  /** The reasoning model field, built by the dialog from the model catalogs. */
  model: ReactNode;
  onChange: (draft: TarsProfileDraft) => void;
  onLimitedChange: (limited: boolean) => void;
}) {
  const { t } = useTranslation(["shell"]);
  const instructionsId = useId();
  const scopeHint = useId();
  const chosen = new Set(draft.repositoryScope.map(normalizeTarsRepositoryPath));
  // A scope may name a repository that is no longer registered; it stays listed so it can be unticked.
  const listed = [...repositories, ...draft.repositoryScope.filter((path) => !repositories.some((entry) => normalizeTarsRepositoryPath(entry.repositoryPath) === normalizeTarsRepositoryPath(path)))
    .map((path) => ({ repositoryPath: path, repositoryName: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path }))];
  const toggle = (path: string, checked: boolean) => onChange({ ...draft, repositoryScope: checked
    ? [...draft.repositoryScope, path] : draft.repositoryScope.filter((entry) => normalizeTarsRepositoryPath(entry) !== normalizeTarsRepositoryPath(path)) });
  return <>
    <label className={sx(base.field)}>{t("shell:tars.profiles.dialog.name")}
      <Input value={draft.name} maxLength={nameMaxLength} required disabled={disabled} data-tars-profile-name=""
        onChange={(event) => onChange({ ...draft, name: event.target.value })} /></label>
    <label className={sx(base.field)}>{t("shell:tars.profiles.dialog.purpose")}
      <Input value={draft.purpose} maxLength={TARS_PROFILE_PURPOSE_MAX_CHARS} disabled={disabled} placeholder={t("shell:tars.profiles.dialog.purposePlaceholder")}
        data-tars-profile-purpose="" onChange={(event) => onChange({ ...draft, purpose: event.target.value })} /></label>
    <div className={sx(base.field)}>
      <label htmlFor={instructionsId}>{t("shell:tars.profiles.dialog.instructions")}</label>
      <PromptTextarea controlOnly id={instructionsId} value={draft.instructions} maxLength={TARS_PROFILE_INSTRUCTIONS_MAX_CHARS} rows={6} disabled={disabled} data-tars-profile-instructions=""
        onChange={(event) => onChange({ ...draft, instructions: event.target.value })} />
      <p className={sx(styles.hint)}>{t("shell:tars.profiles.dialog.instructionsHint")}</p>
    </div>
    <fieldset className={sx(styles.fieldset)} aria-describedby={scopeHint} data-tars-profile-scope={limited ? "limited" : "all"}>
      <legend className={sx(styles.legend)}>{t("shell:tars.profiles.dialog.scope")}</legend>
      <Checkbox checked={!limited} disabled={disabled || !listed.length} label={t("shell:tars.profiles.dialog.scopeAll")} data-tars-profile-scope-all=""
        onCheckedChange={(checked) => { onLimitedChange(checked !== true); if (checked === true) onChange({ ...draft, repositoryScope: [] }); }} />
      {limited ? <ul className={sx(styles.repositories)}>
        {listed.map((repository) => <li key={repository.repositoryPath}>
          <Checkbox checked={chosen.has(normalizeTarsRepositoryPath(repository.repositoryPath))} disabled={disabled} label={repository.repositoryName}
            description={repository.repositoryPath} data-tars-profile-repository={repository.repositoryPath}
            onCheckedChange={(checked) => toggle(repository.repositoryPath, checked === true)} /></li>)}
      </ul> : null}
      <p id={scopeHint} className={sx(styles.hint)}>{t(listed.length ? "shell:tars.profiles.dialog.scopeHint" : "shell:tars.profiles.dialog.scopeEmpty")}</p>
    </fieldset>
    <div className={sx(styles.pairHost)}><div className={sx(styles.pair)}>
      <Select label={t("shell:tars.profiles.dialog.autonomy")} size="sm" value={draft.autonomy ?? INHERIT} disabled={disabled} data-tars-profile-autonomy=""
        onValueChange={(value) => { if (typeof value === "string") onChange({ ...draft, autonomy: value === INHERIT ? null : TarsAutonomyLevelSchema.parse(value) }); }}
        options={[{ value: INHERIT, label: t("shell:tars.profiles.dialog.autonomyInherit", { level: t(`shell:tars.autonomy.level.${globalAutonomy}.label`) }) },
          ...TARS_AUTONOMY_LEVELS.map((level) => ({ value: level, label: t(`shell:tars.autonomy.level.${level}.label`), description: t(`shell:tars.autonomy.level.${level}.description`) }))]} />
      <Select label={t("shell:tars.profiles.dialog.concurrent")} size="sm" value={draft.maxConcurrentWork === null ? NO_LIMIT : String(draft.maxConcurrentWork)} disabled={disabled}
        data-tars-profile-concurrent=""
        onValueChange={(value) => { if (typeof value === "string") onChange({ ...draft, maxConcurrentWork: value === NO_LIMIT ? null : Number(value) }); }}
        options={[...Array.from({ length: TARS_PROFILE_MAX_CONCURRENT_WORK }, (_, index) => ({ value: String(index + 1), label: t("shell:tars.profiles.dialog.concurrentOption", { count: index + 1 }) })),
          { value: NO_LIMIT, label: t("shell:tars.profiles.dialog.concurrentNone") }]} />
    </div></div>
    <p className={sx(styles.hint)}>{t("shell:tars.profiles.dialog.concurrentHint")}</p>
    {model}
  </>;
}

/** The reasoning model of a profile: the one in Tars settings, or its own. */
function TarsProfileModelField({ draft, disabled, onChange }: { draft: TarsProfileDraft; disabled?: boolean; onChange: (draft: TarsProfileDraft) => void }) {
  const { t } = useTranslation(["shell"]);
  const availability = useAppStore((state) => state.providerAvailability);
  const { catalogs } = useProviderModelCatalogs({ enabled: true });
  const models = useMemo(() => buildModelSelectorOptions({ providerIds: TARS_EXECUTION_PROVIDERS, availabilityByProvider: availability,
    modelsByProvider: { codex: catalogs.codex.models, "claude-code": catalogs["claude-code"].models }, enrichmentByModel: buildModelEnrichmentFromCatalogs(catalogs),
  }).filter((option) => option.model && !option.isAuto && option.model !== "auto"), [availability, catalogs]);
  const inherit = useMemo(() => ({ ...buildAutoModelSelectorOption({ providerId: "codex" }), label: t("shell:tars.profiles.dialog.modelInherit"),
    description: t("shell:tars.profiles.dialog.modelInheritDescription") }), [t]);
  const value = draft.model ? models.find((option) => option.providerId === draft.model!.providerId && option.model === draft.model!.model) ?? buildModelSelectorValue(draft.model) : inherit;
  return <div className={sx(base.field)} data-tars-profile-model={draft.model ? "own" : "inherit"}><span>{t("shell:tars.profiles.dialog.model")}</span>
    <ModelSelector disabled={disabled} value={value} options={[inherit, ...models]} triggerAriaLabel={t("shell:tars.profiles.dialog.model")} triggerClassName={sx(base.full)}
      onSelect={({ selection }) => {
        if (selection.isAuto) { onChange({ ...draft, model: null }); return; }
        if (selection.providerId !== "codex" && selection.providerId !== "claude-code") return;
        onChange({ ...draft, model: { providerId: selection.providerId, model: selection.model } });
      }} />
    <p className={sx(styles.hint)}>{t("shell:tars.profiles.dialog.modelHint")}</p></div>;
}

/**
 * Creates a profile or edits one. A template only fills the fields; the
 * profile exists once Create is pressed and the host saved it. A refusal
 * (a taken name, a repository that left the registry) is said in the dialog,
 * which stays open with what was typed.
 */
export function TarsProfileDialog({ open, profile, profiles, repositories, globalAutonomy = TARS_DEFAULT_AUTONOMY, suggestions, onClose, onSave }: {
  open: boolean;
  /** The profile being edited; absent to create one. */
  profile?: TarsProfile | null;
  /** Every saved profile, for the name check and a template's free name. */
  profiles: readonly TarsProfile[];
  repositories: readonly TarsProfileRepository[];
  globalAutonomy?: TarsAutonomyLevel;
  /** Shown above the templates of a new profile. */
  suggestions?: (pick: (choice: TarsProfileSuggestionChoice) => void, busy: boolean) => ReactNode;
  onClose: () => void;
  /** Saves the draft. `requestId` is the same for an unchanged retry, so a lost reply never creates a second profile. */
  onSave: (draft: TarsProfileDraft, requestId: string) => Promise<TarsProfileSaveFailure | null>;
}) {
  return <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
    <DialogContent xstyle={styles.dialog} data-tars-profile-dialog={profile ? "edit" : "create"}>
      {open ? <TarsProfileDialogBody key={profile?.id ?? "new"} profile={profile ?? null} profiles={profiles} repositories={repositories} globalAutonomy={globalAutonomy}
        suggestions={suggestions} onClose={onClose} onSave={onSave} /> : null}
    </DialogContent>
  </Dialog>;
}

function TarsProfileDialogBody({ profile, profiles, repositories, globalAutonomy, suggestions, onClose, onSave }: {
  profile: TarsProfile | null; profiles: readonly TarsProfile[]; repositories: readonly TarsProfileRepository[]; globalAutonomy: TarsAutonomyLevel;
  suggestions?: (pick: (choice: TarsProfileSuggestionChoice) => void, busy: boolean) => ReactNode;
  onClose: () => void; onSave: (draft: TarsProfileDraft, requestId: string) => Promise<TarsProfileSaveFailure | null>;
}) {
  const { t } = useTranslation(["shell"]);
  // A template's texts are read by key name, which the typed translator cannot check.
  const translate = (key: string): string => t(key as never);
  const [template, setTemplate] = useState<TarsProfileTemplateId>("general");
  const [draft, setDraft] = useState<TarsProfileDraft>(() => {
    if (profile) return tarsProfileDraftOf(profile);
    return tarsProfileDraftFromTemplate(TARS_PROFILE_TEMPLATES[0]!, translate, profiles, EMPTY_TARS_PROFILE_DRAFT);
  });
  const [limited, setLimited] = useState(() => Boolean(profile?.repositoryScope.length));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<TarsProfileSaveFailure | null>(null);
  // One request id per draft as sent: a retry of the same draft joins the first save, an edited draft is a new request.
  const request = useRef<{ key: string; id: string } | null>(null);
  const others = useMemo(() => profiles.filter((entry) => entry.id !== profile?.id), [profile?.id, profiles]);
  const problem = tarsProfileDraftProblem(draft, { limited, others });
  const change = (next: TarsProfileDraft) => { setDraft(next); setFailure(null); };
  const pick = (id: TarsProfileTemplateId) => {
    setTemplate(id);
    change(tarsProfileDraftFromTemplate(TARS_PROFILE_TEMPLATES.find((entry) => entry.id === id)!, translate, others, draft));
  };
  const submit = async () => {
    if (busy || problem) return;
    const key = JSON.stringify([draft, limited]);
    if (request.current?.key !== key) request.current = { key, id: `profile-${crypto.randomUUID()}` };
    setBusy(true);
    try {
      const refused = await onSave(limited ? draft : { ...draft, repositoryScope: [] }, request.current.id).catch(() => "failed" as const);
      if (refused) setFailure(refused); else onClose();
    } finally { setBusy(false); }
  };
  const message = failure ? t(`shell:tars.profiles.dialog.refusal.${failure}`)
    : problem === "nameTaken" ? t("shell:tars.profiles.dialog.refusal.nameTaken") : problem === "scopeMissing" ? t("shell:tars.profiles.dialog.scopeNone") : null;
  return <form className={sx(styles.form)} data-tars-profile-form="" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    <DialogHeader>
      <DialogTitle>{t(profile ? "shell:tars.profiles.dialog.editTitle" : "shell:tars.profiles.dialog.createTitle")}</DialogTitle>
      <DialogDescription>{t(profile ? "shell:tars.profiles.dialog.editDescription" : "shell:tars.profiles.dialog.createDescription")}</DialogDescription>
    </DialogHeader>
    <div className={sx(styles.body)}>
      {profile ? null : <>
        {suggestions?.((choice) => {
          const entry = TARS_PROFILE_TEMPLATES.find((candidate) => candidate.id === choice.template);
          if (!entry) return;
          setTemplate(entry.id);
          setLimited(choice.repositoryScope.length > 0);
          change(tarsProfileDraftFromSuggestion(choice, entry, translate, others, draft));
        }, busy)}
        <div className={sx(base.field)}>
          <Select label={t("shell:tars.profiles.dialog.template")} size="sm" value={template} disabled={busy} data-tars-profile-template={template}
            onValueChange={(value) => { const id = TARS_PROFILE_TEMPLATES.find((entry) => entry.id === value)?.id; if (id) pick(id); }}
            options={TARS_PROFILE_TEMPLATES.map((entry) => ({ value: entry.id, label: t(`shell:tars.profiles.templates.${entry.id}.name`), description: t(`shell:tars.profiles.templates.${entry.id}.purpose`) }))} />
          <p className={sx(styles.hint)}>{t("shell:tars.profiles.dialog.templateHint")}</p>
        </div>
      </>}
      <TarsProfileFields draft={draft} nameMaxLength={profile?.id === TARS_DEFAULT_PROFILE_ID ? TARS_DEFAULT_PROFILE_NAME_MAX_CHARS : undefined} limited={limited} repositories={repositories} globalAutonomy={globalAutonomy} disabled={busy} onChange={change}
        onLimitedChange={(next) => { setLimited(next); setFailure(null); }} model={<TarsProfileModelField draft={draft} disabled={busy} onChange={change} />} />
    </div>
    <DialogFooter>
      {message ? <p role="alert" className={sx(styles.error)} data-tars-profile-error={failure ?? problem ?? ""}>{message}</p> : null}
      <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>{t("shell:tars.profiles.dialog.cancel")}</Button>
      <Button type="submit" disabled={busy || Boolean(problem)} data-tars-profile-submit="">{t(profile ? "shell:tars.profiles.dialog.save" : "shell:tars.profiles.dialog.create")}</Button>
    </DialogFooter>
  </form>;
}
