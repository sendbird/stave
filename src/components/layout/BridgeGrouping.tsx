import * as stylex from "@stylexjs/stylex";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { useTranslation } from "@/i18n";
import { Checkbox } from "@/components/aui/components/Checkbox";
import { SegmentedControl } from "@/components/system/SegmentedControl";
import { useBridgeGroupingStore } from "@/store/bridge-grouping-store";
import { useBridgeSelectionStore } from "@/store/bridge-selection-store";
import type { BridgeGrouping } from "@/lib/bridge/status-groups";

export function BridgeGroupingControl() {
  const { t } = useTranslation(["bridge"]);
  const grouping = useBridgeGroupingStore((state) => state.grouping);
  return <SegmentedControl<BridgeGrouping> aria-label={t("bridge:grouping.label")} value={grouping} onValueChange={useBridgeGroupingStore.getState().setGrouping}
    options={(["default", "repository", "status"] as const).map((value) => ({ value, label: t(`bridge:grouping.${value}`) }))} />;
}
export function BridgeGroupHeader({ title, keys, controlOnly = false }: { title: string; keys: readonly string[]; controlOnly?: boolean }) {
  const selected = useBridgeSelectionStore((state) => state.selectedKeys);
  const count = keys.filter((key) => selected.has(key)).length;
  return <Checkbox disabled={!keys.length} xstyle={controlOnly ? styles.control : undefined} controlOnly={controlOnly} aria-label={`${title} (${keys.length})`} checked={keys.length > 0 && count === keys.length} indeterminate={count > 0 && count < keys.length}
    label={`${title} (${keys.length})`} onCheckedChange={() => useBridgeSelectionStore.getState().selectGroup(keys)} />;
}

const styles = stylex.create({ control: { minInlineSize: vars["--aui-control-mark-size-lg"], minBlockSize: vars["--aui-control-mark-size-lg"] } });
