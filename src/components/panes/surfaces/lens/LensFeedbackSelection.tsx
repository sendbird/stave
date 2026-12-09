import { i18n, useTranslation } from "@/i18n";
import { useState } from "react";
import { Checkbox } from "@/components/aui/components/Checkbox";
import { Button } from "@/components/aui/components/Button";
import { sx } from "@/components/aui/utils/stylex";
import type { LensAnnotation } from "@/lib/lens/lens.types";
import { feedbackStyles as styles } from "./lens-feedback.styles";

export function LensFeedbackSelection({ annotations, onRemove }: {
  annotations: LensAnnotation[];
  onRemove: (annotations: LensAnnotation[]) => void;
}) {
  useTranslation();
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const removed = annotations.filter((entry) => excluded.has(entry.id));
  function apply() {
    onRemove(removed);
    setExcluded(new Set());
  }
  return <details className={sx(styles.editor)}>
    <summary>{i18n.t("lens:lensFeedbackSelection.commentCount", { count: annotations.length })}</summary>
    <div className={sx(styles.editor)}>
      {annotations.map((entry) => <Checkbox key={entry.id} checked={!excluded.has(entry.id)} label={`${entry.pin}. ${entry.comment}`} onCheckedChange={(checked) => setExcluded((current) => {
        const next = new Set(current); if (checked) next.delete(entry.id); else next.add(entry.id); return next;
      })} />)}
      {removed.length ? <Button size="xs" onClick={apply}>{i18n.t("lens:lensFeedbackSelection.removeCount", { count: removed.length })}</Button> : null}
      <p className={sx(styles.hint)}>{i18n.t("lens:lensFeedbackSelection.removalUpdatesTheDraftAndPagePins")}</p>
    </div>
  </details>;
}
