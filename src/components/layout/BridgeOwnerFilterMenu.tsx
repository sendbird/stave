import { UserRound } from "lucide-react";
import { useTranslation } from "@/i18n";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui";
import { BRIDGE_OWNER_FILTER_OPTIONS, type BridgeOwnerFilter } from "@/lib/bridge/task-owner";

export function isBridgeOwnerFilter(value: unknown): value is BridgeOwnerFilter {
  return BRIDGE_OWNER_FILTER_OPTIONS.some((option) => option.value === value);
}

/**
 * Bridge's owner filter. One icon-sized trigger, so the toolbar keeps the
 * layout switch on its line; a narrowed owner shows as an applied-filter chip
 * and in the trigger's name, and the trigger stays pressed while it narrows.
 */
export function BridgeOwnerFilterMenu(props: { value: BridgeOwnerFilter; onChange: (value: BridgeOwnerFilter) => void }) {
  const { t } = useTranslation(["bridge"]);
  const label = t("bridge:ownerFilter.label");
  const current = BRIDGE_OWNER_FILTER_OPTIONS.find((option) => option.value === props.value);
  const narrowed = props.value !== "all";
  const name = narrowed && current ? t("bridge:ownerFilter.labelWithValue", { value: current.label }) : label;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant={narrowed ? "secondary" : "ghost"}
            aria-label={name}
            title={name}
            data-bridge-owner-filter={props.value}
          />
        }
      >
        <UserRound aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={props.value}
          onValueChange={(value: unknown) => {
            if (isBridgeOwnerFilter(value)) props.onChange(value);
          }}
        >
          {BRIDGE_OWNER_FILTER_OPTIONS.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
