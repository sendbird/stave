import { X } from "lucide-react";
import { useTranslation } from "@/i18n";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { sx } from "@/components/aui/utils/stylex";
import { Button } from "@/components/ui";
import type { TarsProfileSuggestionChoice } from "@/lib/tars/profile-form";
import type { TarsProfileSuggestion } from "@/lib/tars/profile-suggestions";
import { tarsProfileStyles as styles } from "./tars-profiles.styles";

/** The name a repository goes by: the registered one, else the last part of its path. */
function repositoryNameOf(repositoryPath: string, repositories: readonly { repositoryPath: string; repositoryName: string }[]): string {
  return repositories.find((entry) => entry.repositoryPath === repositoryPath)?.repositoryName
    || repositoryPath.split(/[\\/]/).filter(Boolean).at(-1) || repositoryPath;
}

/**
 * "Suggested for you" at the top of the New profile dialog: up to three
 * profiles the user's own recent work points to, each with the count it rests
 * on. Use fills the form and creates nothing; the X puts a suggestion away
 * for good. Nothing shows when there is nothing to suggest.
 */
export function TarsProfileSuggestions({ suggestions, repositories, disabled, onUse, onDismiss }: {
  suggestions: readonly TarsProfileSuggestion[];
  repositories: readonly { repositoryPath: string; repositoryName: string }[];
  disabled?: boolean;
  onUse: (suggestion: TarsProfileSuggestion, choice: TarsProfileSuggestionChoice) => void;
  onDismiss: (suggestion: TarsProfileSuggestion) => void;
}) {
  const { t } = useTranslation(["shell"]);
  if (!suggestions.length) return null;
  return <section className={sx(styles.suggestions)} aria-label={t("shell:tars.profiles.suggestions.title")} data-tars-profile-suggestions={suggestions.length}>
    <div>
      <h3 className={sx(styles.noticeTitle)}>{t("shell:tars.profiles.suggestions.title")}</h3>
      <p className={sx(styles.hint)}>{t("shell:tars.profiles.suggestions.hint")}</p>
    </div>
    <ul className={sx(styles.list)}>
      {suggestions.map((suggestion) => {
        const repository = suggestion.repositoryPath ? repositoryNameOf(suggestion.repositoryPath, repositories) : null;
        const name = repository ?? t(`shell:tars.profiles.templates.${suggestion.template}.name`);
        // A suggestion without a repository always names a kind of work, never General.
        const evidence = repository
          ? t("shell:tars.profiles.suggestions.evidence.repository", { matched: suggestion.matched, total: suggestion.total, repository })
          : t(`shell:tars.profiles.suggestions.evidence.${suggestion.template === "general" ? "bugFixer" : suggestion.template}`, { matched: suggestion.matched, total: suggestion.total });
        const dismiss = t("shell:tars.profiles.suggestions.dismiss", { name });
        return <li key={suggestion.id} className={sx(styles.suggestion)} data-tars-profile-suggestion={suggestion.id}>
          <div className={sx(styles.suggestionCopy)}>
            {/* i18n-ignore: a template's translated name or the repository's own name */}
            <p className={sx(styles.rowName)}>{name}</p>
            <p className={sx(styles.hint)}>{evidence}</p>
          </div>
          <div className={sx(styles.rowActions)}>
            <Button type="button" variant="secondary" size="sm" disabled={disabled} aria-label={t("shell:tars.profiles.suggestions.useLabel", { name })} data-tars-profile-suggestion-use=""
              onClick={() => onUse(suggestion, { template: suggestion.template, repositoryScope: suggestion.repositoryPath ? [suggestion.repositoryPath] : [], ...(repository ? { name: repository } : {}) })}>
              {t("shell:tars.profiles.suggestions.use")}</Button>
            <Tooltip content={dismiss}><Button type="button" variant="ghost" size="icon-sm" disabled={disabled} aria-label={dismiss} data-tars-profile-suggestion-dismiss=""
              onClick={() => onDismiss(suggestion)}><X /></Button></Tooltip>
          </div>
        </li>;
      })}
    </ul>
  </section>;
}
