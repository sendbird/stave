import * as stylex from "@stylexjs/stylex";
import { useTranslation } from "@/i18n";
import { Button } from "@/components/ui";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import type { TarsIntakeSource } from "@/lib/tars/intake";
import type { TarsWorkTarget } from "@/lib/tars/selected-work";
import type { TarsResponsibility } from "@/lib/tars/types";
import type { TarsIntakeStatus } from "@/store/tars-intake";

const styles = stylex.create({
  root: { display: "flex", flexDirection: "column", gap: vars["--aui-space-4"], minWidth: 0, paddingInline: vars["--aui-space-8"] },
  line: { margin: 0, minWidth: 0, color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-caption"], overflowWrap: "anywhere" },
  value: { color: vars["--aui-color-text"] },
  choice: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars["--aui-space-8"], minWidth: 0 },
  note: { margin: 0, flex: "1 1 14rem", minWidth: 0, color: vars["--aui-color-warning-text"], fontSize: vars["--aui-font-size-caption"], overflowWrap: "anywhere" },
  actions: { display: "flex", flexWrap: "wrap", gap: vars["--aui-space-4"] },
});

/** A repository's folder name, the project a source or a work runs in. */
export function tarsProjectName(repositoryPath: string | null | undefined) {
  return repositoryPath ? repositoryPath.split(/[\\/]/).filter(Boolean).at(-1) ?? repositoryPath : null;
}

/**
 * Above the message box after a Task message was imported: where the context
 * came from and which work the draft sends to, as two separate lines. When
 * they differ the user keeps the work, chooses again or cancels the import in
 * place; until then nothing is sent.
 */
export function TarsIntakeSourceHeader({ source, target, status, rowOf, disabled, onKeep, onChoose, onCancel }: {
  source: TarsIntakeSource | null;
  target: TarsWorkTarget | undefined;
  status: TarsIntakeStatus;
  rowOf: (responsibilityId: string) => TarsResponsibility | undefined;
  disabled: boolean;
  onKeep: () => void;
  onChoose: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation(["shell"]);
  if (!source || status === "none") return null;
  const row = target ? rowOf(target.responsibilityId) : undefined;
  const sourceValue = source.project ? t("shell:tars.intake.taskSource.place", { title: source.taskTitle, project: source.project }) : source.taskTitle;
  const project = tarsProjectName(row?.repositoryPath);
  const targetValue = !target ? t("shell:tars.intake.taskSource.noTarget")
    : row ? project ? t("shell:tars.intake.taskSource.place", { title: row.title, project }) : row.title : t("shell:tars.selection.unavailableLabel");
  const holding = status === "mismatch" || status === "choosing";
  return <div className={sx(styles.root)} data-tars-intake-source={source.taskId} data-tars-intake-status={status}>
    <p className={sx(styles.line)} data-tars-intake-from="">{t("shell:tars.intake.taskSource.from")} <span className={sx(styles.value)}>{sourceValue}</span></p>
    <p className={sx(styles.line)} data-tars-intake-to="">{t("shell:tars.intake.taskSource.to")} <span className={sx(styles.value)}>{targetValue}</span></p>
    <div className={sx(styles.choice)} role="group" aria-label={t("shell:tars.intake.taskSource.choiceLabel")}>
      {holding ? <p className={sx(styles.note)} role="status" data-tars-intake-hold="">
        {t(status === "mismatch" ? "shell:tars.intake.taskSource.mismatch" : "shell:tars.intake.taskSource.choosing")}</p> : null}
      <div className={sx(styles.actions)}>
        {status === "mismatch" ? <>
          <Button type="button" size="xs" variant="outline" disabled={disabled} data-tars-intake-action="keep" onClick={onKeep}>{t("shell:tars.intake.taskSource.keep")}</Button>
          <Button type="button" size="xs" variant="outline" disabled={disabled} data-tars-intake-action="choose" onClick={onChoose}>{t("shell:tars.intake.taskSource.chooseAgain")}</Button>
        </> : null}
        <Button type="button" size="xs" variant="ghost" disabled={disabled} data-tars-intake-action="cancel" onClick={onCancel}>{t("shell:tars.intake.taskSource.cancel")}</Button>
      </div>
    </div>
  </div>;
}
