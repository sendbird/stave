import { sx } from "../aui/utils/stylex";
import { overlayLayout } from "./overlay-layout.styles";
import { Select as AuiSelect } from "../aui/components/Select";

import * as React from "react";
import { Select as SelectPrimitive } from "@base-ui/react/select";

import { UI_LAYER_CLASS } from "@/lib/ui-layers";
import { ChevronDownIcon, CheckIcon, ChevronUpIcon } from "lucide-react";

type SelectProps<Value> = Omit<
  SelectPrimitive.Root.Props<Value, false>,
  "multiple" | "onValueChange"
> & {
  onValueChange?: (
    value: Value,
    eventDetails: SelectPrimitive.Root.ChangeEventDetails,
  ) => void;
};

function inferSelectItems(children: React.ReactNode) {
  const items: Array<{ label: React.ReactNode; value: unknown }> = [];

  function visit(node: React.ReactNode) {
    React.Children.forEach(node, (child) => {
      if (!React.isValidElement<SelectPrimitive.Item.Props>(child)) {
        return;
      }
      if (child.type === SelectItem) {
        items.push({
          label: child.props.children,
          value: child.props.value,
        });
        return;
      }
      visit(child.props.children);
    });
  }

  visit(children);
  return items;
}

function Select<Value = string>({
  children,
  items,
  onValueChange,
  ...props
}: SelectProps<Value>) {
  // Radix resolved the selected ItemText automatically. Base UI intentionally
  // requires Root.items, so infer the same label map for our JSX-based API.
  const inferredItems = React.useMemo(
    () => (items === undefined ? inferSelectItems(children) : undefined),
    [children, items],
  );

  return (
    <SelectPrimitive.Root
      data-slot="select"
      items={items ?? inferredItems}
      {...props}
      onValueChange={(value, eventDetails) => {
        if (value !== null) {
          onValueChange?.(value, eventDetails);
        }
      }}
    >
      {children}
    </SelectPrimitive.Root>
  );
}

function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return (
    <AuiSelect.Group
      data-slot="select-group"
      className={className}
      {...props}
    />
  );
}

function SelectValue({ className, ...props }: SelectPrimitive.Value.Props) {
  return (
    <AuiSelect.Value
      data-slot="select-value"
      className={className}
      {...props}
    />
  );
}

/**
 * `data-size` is no longer forwarded here. AUI `Select.Trigger` publishes its
 * own theme identity on that exact attribute name (`themeProps("select-trigger",
 * { size })`, whose target declares `axes: { size: ["xs","sm","md","lg"] }`),
 * spread after the caller's props, so this wrapper's spelling was overwritten
 * before it reached the DOM. The rendered button carries the AUI rung —
 * `"default"` reads as `data-size="md"`.
 */
function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: SelectPrimitive.Trigger.Props & {
  size?: "sm" | "default";
}) {
  return (
    <AuiSelect.Trigger
      data-slot="select-trigger"
      size={size === "sm" ? "sm" : "md"}
      className={className}
      {...props}
    >
      {children}
      {/*
       * The chevron goes in as children. AUI's Icon draws its own 16px chevron
       * only when it has none, so rendering the Icon AS a chevron
       * (`render={<ChevronDownIcon />}`) nested one svg inside the other and two
       * chevrons overlapped like a check. Children keep the density-scaled size.
       */}
      <AuiSelect.Icon>
        <ChevronDownIcon aria-hidden className={sx(overlayLayout.selectArrow)} />
      </AuiSelect.Icon>
    </AuiSelect.Trigger>
  );
}

function SelectContent({
  className,
  children,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  alignItemWithTrigger = true,
  collisionBoundary,
  collisionPadding,
  sticky,
  positionMethod,
  collisionAvoidance,
  ...props
}: SelectPrimitive.Popup.Props &
  Pick<
    SelectPrimitive.Positioner.Props,
    | "align"
    | "alignOffset"
    | "side"
    | "sideOffset"
    | "alignItemWithTrigger"
    | "collisionBoundary"
    | "collisionPadding"
    | "sticky"
    | "positionMethod"
    | "collisionAvoidance"
  >) {
  return (
    <AuiSelect.Portal>
      <AuiSelect.Positioner
        data-ui-popup-positioner=""
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        alignItemWithTrigger={alignItemWithTrigger}
        collisionBoundary={collisionBoundary}
        collisionPadding={collisionPadding}
        sticky={sticky}
        positionMethod={positionMethod}
        collisionAvoidance={collisionAvoidance}
        className={UI_LAYER_CLASS.popover}
      >
        <AuiSelect.Popup
          data-slot="select-content"
          data-align-trigger={alignItemWithTrigger}
          className={className}
          {...props}
        >
          <SelectScrollUpButton />
          <AuiSelect.List xstyle={overlayLayout.selectList}>
            {children}
          </AuiSelect.List>
          <SelectScrollDownButton />
        </AuiSelect.Popup>
      </AuiSelect.Positioner>
    </AuiSelect.Portal>
  );
}

function SelectLabel({
  className,
  ...props
}: SelectPrimitive.GroupLabel.Props) {
  return (
    <AuiSelect.GroupLabel
      data-slot="select-label"
      className={className}
      {...props}
    />
  );
}

function SelectItem({
  className,
  children,
  ...props
}: SelectPrimitive.Item.Props) {
  return (
    <AuiSelect.Item
      data-slot="select-item"
      className={className}
      {...props}
    >
      <AuiSelect.ItemText xstyle={overlayLayout.selectLabel}>
        {children}
      </AuiSelect.ItemText>
      <AuiSelect.ItemIndicator
        render={
          <span className={sx(overlayLayout.selectIndicator)} />
        }
      >
        <CheckIcon className={sx(overlayLayout.decorative)} />
      </AuiSelect.ItemIndicator>
    </AuiSelect.Item>
  );
}

function SelectSeparator({
  className,
  ...props
}: SelectPrimitive.Separator.Props) {
  return (
    <AuiSelect.Separator
      data-slot="select-separator"
      className={className}
      {...props}
    />
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <AuiSelect.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={className}
      {...props}
    >
      <ChevronUpIcon />
    </AuiSelect.ScrollUpArrow>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <AuiSelect.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={className}
      {...props}
    >
      <ChevronDownIcon />
    </AuiSelect.ScrollDownArrow>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
