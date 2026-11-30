import * as stylex from "@stylexjs/stylex";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { Badge } from "@/components/ui";
import { useTranslation } from "@/i18n";
import type { TarsQuestionPreview as QuestionPreview } from "@/lib/tars/types";

export function TarsPriorEvidence({ evidence }: { evidence: string }) {
  const { t } = useTranslation(["shell"]);
  return <p className={sx(styles.text)} data-tars-prior-evidence="">
    <span className={sx(styles.label)}>{t("shell:tars.decision.priorEvidence")}</span> {evidence}
  </p>;
}

/** Read-only choices. The waiting decision in Tars owns the answer. */
export function TarsQuestionPreview({ question }: { question: QuestionPreview }) {
  const { t } = useTranslation(["composer"]);
  return <div className={sx(styles.preview)} data-tars-question-preview="">
    <p className={sx(styles.text, styles.question)}>{question.question}</p>
    {question.priorEvidence ? <TarsPriorEvidence evidence={question.priorEvidence} /> : null}
    <ul className={sx(styles.options)}>
      {question.options.map((option, index) => (
        <li key={option.label} className={sx(styles.text)}>
          {/* The same recommended chip as the answer rows, so the choice reads the same everywhere. */}
          <span className={sx(styles.labelRow)}>
            <span className={sx(styles.label)}>{option.label}</span>
            {question.recommended === index ? (
              <Badge variant="secondary" size="sm">{t("composer:userInputCard.copy")}</Badge>
            ) : null}
          </span>
          <p className={sx(styles.text, styles.rationale)}>{option.rationale}</p>
        </li>
      ))}
    </ul>
  </div>;
}

const styles = stylex.create({
  preview: { display: "grid", gap: vars["--aui-space-8"], minWidth: 0 },
  options: { display: "grid", gap: vars["--aui-space-4"], listStyle: "none", margin: 0, padding: 0 },
  text: { margin: 0, overflowWrap: "anywhere", whiteSpace: "pre-wrap" },
  question: { fontWeight: vars["--aui-font-weight-semibold"] },
  label: { fontWeight: vars["--aui-font-weight-medium"] },
  labelRow: { alignItems: "center", display: "flex", flexWrap: "wrap", gap: vars["--aui-space-8"], minWidth: 0 },
  rationale: { color: vars["--aui-color-text-muted"] },
});
