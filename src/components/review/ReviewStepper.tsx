import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { sx } from "@/components/aui/utils/stylex";
import { useTranslation } from "@/i18n";
import { formatNumber } from "@/i18n/format";
import { reviewStyles as styles } from "./review.styles";

export function ReviewStepper(props: {
  index: number;
  count: number;
  kind: "comments" | "diff";
  onSelect: (index: number) => void;
}) {
  const { t } = useTranslation(["review"]);
  if (!props.count) return null;
  const previous = props.kind === "comments" ? t("review:comments.previous") : t("review:diff.previous");
  const next = props.kind === "comments" ? t("review:comments.next") : t("review:diff.next");
  return <div className={sx(styles.stepper)}>
    <Button iconOnly size="sm" variant="quiet" aria-label={previous} title={previous}
      onClick={() => props.onSelect(props.index <= 0 ? props.count - 1 : props.index - 1)}>
      <ChevronUp aria-hidden />
    </Button>
    <span role="status" aria-live="polite">
      {t("review:diff.position", { current: formatNumber(props.index + 1), total: formatNumber(props.count) })}
    </span>
    <Button iconOnly size="sm" variant="quiet" aria-label={next} title={next}
      onClick={() => props.onSelect((props.index + 1) % props.count)}>
      <ChevronDown aria-hidden />
    </Button>
  </div>;
}
