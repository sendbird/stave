import * as stylex from "@stylexjs/stylex";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { disclosureChevron } from "@/components/aui/recipes/disclosure-chevron";
import { Button } from "@/components/aui/components/Button";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";

export function TaskDisclosure({ icon: Icon, label, expanded, onToggle, testId }: {
  icon: LucideIcon;
  label: string;
  expanded: boolean;
  onToggle: () => void;
  testId?: string;
}) {
  return (
    <Button variant="quiet" size="sm" xstyle={styles.trigger} data-testid={testId}
      aria-expanded={expanded} onClick={onToggle}>
      <Icon aria-hidden />
      <span className={sx(styles.label)}>{label}</span>
      <ChevronRight aria-hidden className={sx(disclosureChevron.base, expanded && disclosureChevron.openQuarter)} />
    </Button>
  );
}

const styles = stylex.create({
  trigger: {
    width: "100%",
    paddingInline: 0,
    gap: vars["--aui-space-8"],
    fontSize: vars["--aui-font-size-row"],
  },
  label: { flex: "1 1 auto", minWidth: 0, textAlign: "start", overflow: "hidden", textOverflow: "ellipsis" },
});
